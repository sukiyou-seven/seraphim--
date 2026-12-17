package main

// 证书自动续期：每小时扫一遍 tls_type=acme 的站点，到期不足 30 天（或证书
// 文件丢失）就重新走 webroot HTTP-01 签发并部署。上传的证书和外部证书
// 不归这里管——面板不替别人续期。
//
// 站点停用时跳过：HTTP-01 验证需要站点在线（80 端口可访问），停用站点
// 连 webroot 都不在 nginx 视野里，续了也签不出来。等下次启用且临近到期
// 时会自然补上。

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/pem"
	"log"
	"os"
	"strings"
	"sync"
	"time"
)

const certRenewalRemaining = 30 * 24 * time.Hour

type certRenewalManager struct {
	sites  *siteManager
	issuer certificateIssuer
	stop   chan struct{}
	once   sync.Once
}

func newCertRenewalManager(sites *siteManager, issuer certificateIssuer) *certRenewalManager {
	return &certRenewalManager{sites: sites, issuer: issuer, stop: make(chan struct{})}
}

func (rm *certRenewalManager) Start() {
	go rm.loop()
}

func (rm *certRenewalManager) Stop() {
	rm.once.Do(func() { close(rm.stop) })
}

func (rm *certRenewalManager) loop() {
	// 启动 1 分钟后先扫一遍，之后每小时一次。证书检查只是读文件解析，
	// 这个频率便宜到可以忽略。
	timer := time.NewTimer(time.Minute)
	defer timer.Stop()
	for {
		select {
		case <-rm.stop:
			return
		case <-timer.C:
		}
		rm.tick()
		timer.Reset(time.Hour)
	}
}

func (rm *certRenewalManager) tick() {
	listing, err := rm.sites.list()
	if err != nil {
		log.Printf("证书续期：站点列表不可用：%v", err)
		return
	}
	now := time.Now()
	for _, item := range listing.Items {
		if !renewalDue(item, now) {
			continue
		}
		rm.renew(item)
	}
}

// renewalDue 判断一个站点是否需要续期：面板签发、已启用、证书缺失或快到期。
func renewalDue(item site, now time.Time) bool {
	if item.TLSType != "acme" || !item.TLS || !item.Enabled {
		return false
	}
	for _, domain := range item.Domains {
		if strings.HasPrefix(strings.TrimSpace(domain), "*.") {
			return false // HTTP-01 签不出来，签发入口本来也拦了泛域名
		}
	}
	certificatePath, _ := siteCertificatePaths(item)
	data, err := os.ReadFile(certificatePath)
	if err != nil {
		return true // 证书文件丢了，重新签一张
	}
	block, _ := pem.Decode(data)
	if block == nil || block.Type != "CERTIFICATE" {
		return true
	}
	leaf, err := x509.ParseCertificate(block.Bytes)
	if err != nil {
		return true
	}
	return !now.Before(leaf.NotAfter.Add(-certRenewalRemaining))
}

func (rm *certRenewalManager) renew(item site) {
	ctx, cancel := context.WithTimeout(context.Background(), 180*time.Second)
	defer cancel()
	log.Printf("证书续期：开始处理 %s（%s）", item.ID, strings.Join(item.Domains, ", "))
	certificate, privateKey, err := rm.issuer.Issue(ctx, item.Domains, documentRoot(item), "", false)
	if err != nil {
		log.Printf("证书续期：%s 签发失败：%v", item.ID, err)
		return
	}
	if err := rm.sites.deployCertificate(item.Provider, item.ID, certificate, privateKey); err != nil {
		// tls.X509KeyPair 之外还有一个部署前校验，顺带确认新证书真的可用。
		if _, pairErr := tls.X509KeyPair([]byte(certificate), []byte(privateKey)); pairErr == nil {
			log.Printf("证书续期：%s 部署失败：%v", item.ID, err)
		} else {
			log.Printf("证书续期：%s 部署失败（新证书无效）：%v", item.ID, err)
		}
		return
	}
	log.Printf("证书续期：%s 完成，HTTPS 已更新", item.ID)
}
