package main

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// siteCertificateExists 判断网站已部署的证书文件是否还在。
func siteCertificateExists(item site) bool {
	certificate, key := siteCertificatePaths(item)
	for _, path := range []string{certificate, key} {
		if info, err := os.Stat(path); err != nil || !info.Mode().IsRegular() {
			return false
		}
	}
	return true
}

func readSiteCertificate(item site) (string, string, error) {
	certificatePath, keyPath := siteCertificatePaths(item)
	certificate, err := os.ReadFile(certificatePath)
	if err != nil {
		return "", "", err
	}
	privateKey, err := os.ReadFile(keyPath)
	if err != nil {
		return "", "", err
	}
	return string(certificate), string(privateKey), nil
}

// describeRoot 把逻辑网站目录解析成实际落盘目录。管理站点会显示
// /data/seraphim/web/...，外部静态站会显示项目目录的真实路径。
func (sm *siteManager) describeRoot(item site) site {
	if resolved, err := filepath.EvalSymlinks(documentRoot(item)); err == nil {
		item.ResolvedDocumentRoot = resolved
	}
	return item
}

// certificateCovers 判断证书是否覆盖站点域名。泛域名用一个探针主机名
// 走 x509 的标准匹配，证书里写的是 *.example.com 还是精确域名都能认。
func certificateCovers(leaf *x509.Certificate, domain string) error {
	probe := domain
	if strings.HasPrefix(domain, "*.") {
		probe = "sera-probe." + strings.TrimPrefix(domain, "*.")
	}
	if err := leaf.VerifyHostname(probe); err != nil {
		return fmt.Errorf("证书未覆盖网站域名 %s", domain)
	}
	return nil
}

// safeCertificatePath 只接受能安全写进 nginx 配置的绝对路径。
// 证书文件名里可能有 "*"，所以通配符本身是允许的。
func safeCertificatePath(path string) bool {
	if !filepath.IsAbs(path) || filepath.Clean(path) != path {
		return false
	}
	for _, r := range path {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9':
		case r == '/' || r == '.' || r == '_' || r == '-' || r == '*' || r == '@' || r == '+':
		default:
			return false
		}
	}
	return true
}

func validateCertificatePath(path string) error {
	if !safeCertificatePath(path) {
		return errors.New("证书路径必须是绝对路径，且不能包含空格、引号或配置字符")
	}
	info, err := os.Stat(path)
	if err != nil {
		return fmt.Errorf("读取证书路径失败：%w", err)
	}
	if !info.Mode().IsRegular() {
		return errors.New("证书路径不是普通文件")
	}
	if info.Size() == 0 || info.Size() > 1<<20 {
		return errors.New("证书文件大小无效")
	}
	return nil
}

// validateExternalCertificate 校验发布方自己的证书与私钥：可读、匹配、
// 在有效期内，并且覆盖站点用到的全部域名（含通配符）。
func validateExternalCertificate(certificatePath, keyPath string, domains []string) error {
	if err := validateCertificatePath(certificatePath); err != nil {
		return err
	}
	if err := validateCertificatePath(keyPath); err != nil {
		return err
	}
	certificate, err := os.ReadFile(certificatePath)
	if err != nil {
		return fmt.Errorf("读取证书失败：%w", err)
	}
	privateKey, err := os.ReadFile(keyPath)
	if err != nil {
		return fmt.Errorf("读取私钥失败：%w", err)
	}
	pair, err := tls.X509KeyPair(certificate, privateKey)
	if err != nil {
		return fmt.Errorf("证书与私钥不匹配：%w", err)
	}
	leaf, err := x509.ParseCertificate(pair.Certificate[0])
	if err != nil {
		return err
	}
	now := time.Now()
	if now.Before(leaf.NotBefore.Add(-5*time.Minute)) || !now.Before(leaf.NotAfter) {
		return errors.New("证书尚未生效或已过期")
	}
	for _, domain := range domains {
		if err := certificateCovers(leaf, domain); err != nil {
			return err
		}
	}
	return nil
}

// describeCertificate 给列表里的网站补上已部署证书的信息。
//
// 证书本身没有单独的元数据文件：网站是否启用 HTTPS 记在 site.TLS 上，证书内容就在
// sites/certificates 下。列表要显示「到期时间/覆盖域名」时现读一次证书文件即可，
// 读不到或解析失败就保持原样——列表不能因为一张坏证书而失败。
func (sm *siteManager) describeCertificate(item site) site {
	if !item.TLS {
		return item
	}
	certificatePath, _ := siteCertificatePaths(item)
	data, err := os.ReadFile(certificatePath)
	if err != nil {
		return item
	}
	// fullchain 的第一个块是站点自己的证书，中间证书跟在后面。
	block, _ := pem.Decode(data)
	if block == nil || block.Type != "CERTIFICATE" {
		return item
	}
	leaf, err := x509.ParseCertificate(block.Bytes)
	if err != nil {
		return item
	}
	item.TLSDomains = leaf.DNSNames
	item.TLSExpiresAt = leaf.NotAfter.UTC().Format(time.RFC3339)
	item.TLSIssuer = leaf.Issuer.CommonName
	return item
}

func (sm *siteManager) deployCertificate(provider, id, certificate, privateKey string) error {
	if len(certificate) == 0 || len(privateKey) == 0 || len(certificate) > 192<<10 || len(privateKey) > 64<<10 {
		return errors.New("证书或私钥大小无效")
	}
	pair, err := tls.X509KeyPair([]byte(certificate), []byte(privateKey))
	if err != nil {
		return fmt.Errorf("证书与私钥不匹配：%w", err)
	}
	leaf, err := x509.ParseCertificate(pair.Certificate[0])
	if err != nil {
		return err
	}
	if block, _ := pem.Decode([]byte(certificate)); block == nil {
		return errors.New("证书 PEM 无效")
	}
	if !time.Now().Before(leaf.NotAfter) || time.Now().Before(leaf.NotBefore.Add(-5*time.Minute)) {
		return errors.New("证书尚未生效或已过期")
	}
	if !sm.software.beginServiceAction() {
		return errors.New("另一个软件操作正在进行")
	}
	defer sm.software.endServiceAction()
	sm.mu.Lock()
	defer sm.mu.Unlock()
	item, err := sm.read(provider, id)
	if err != nil {
		return err
	}
	if !item.Enabled {
		return errors.New("请先启用网站")
	}
	for _, domain := range item.Domains {
		if err := certificateCovers(leaf, domain); err != nil {
			return err
		}
	}
	for _, other := range siteProviders {
		if other.ID == provider {
			continue
		}
		files, err := os.ReadDir(sm.siteDir(other.ID))
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
		for _, file := range files {
			if !strings.HasSuffix(file.Name(), ".json") {
				continue
			}
			site, err := sm.read(other.ID, strings.TrimSuffix(file.Name(), ".json"))
			if err != nil {
				return err
			}
			if site.TLS && site.Enabled {
				return fmt.Errorf("443 端口已由 %s 网站占用", other.Name)
			}
		}
	}
	// 面板托管证书时，站点不再引用发布方自己的外部路径。
	item.CertificatePath, item.KeyPath = "", ""
	// 上传的证书面板不负责续期，之前的在线签发标记就此作废。
	item.TLSType = ""
	certPath, keyPath := siteCertificatePaths(item)
	paths := []string{certPath, keyPath, sm.metaPath(provider, id), sm.confPath(provider, id), sm.basePath(provider)}
	snapshots := make([]siteSnapshot, 0, len(paths))
	for _, path := range paths {
		old, err := snapshotSite(path)
		if err != nil {
			return err
		}
		snapshots = append(snapshots, old)
	}
	if !snapshots[3].exists || !snapshots[4].exists {
		return errors.New("网站配置缺失")
	}
	if err := os.MkdirAll(filepath.Dir(certPath), 0700); err != nil {
		return err
	}
	changed := true
	defer func() {
		if changed {
			restoreSites(snapshots)
		}
	}()
	if err := atomicSiteWrite(certPath, []byte(certificate), 0600); err != nil {
		return err
	}
	if err := atomicSiteWrite(keyPath, []byte(privateKey), 0600); err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	// 部署证书时会重写 vhost，顺手确保站点目录归共享账户、对应版本的 FPM 就绪，
	// 并拿到 vhost 要转发到的地址。老站点可能还停在旧账户上，这里一并纠正。
	phpTarget := ""
	var certErr error
	if item.Kind == "static" || item.Kind == "php" {
		if item.DocumentRoot == "" || item.DocumentRoot == item.Root {
			if err := sm.prepareSiteRoot(item); err != nil {
				return err
			}
		}
	}
	if item.Kind == "php" {
		if certErr = sm.ensurePHP(ctx, item.PHPVersion); certErr != nil {
			return certErr
		}
		if phpTarget, certErr = sm.phpTarget(item.PHPVersion); certErr != nil {
			return certErr
		}
	}
	item.TLS = true
	metadata, _ := json.MarshalIndent(item, "", "  ")
	if err := atomicSiteWrite(paths[2], append(metadata, '\n'), 0644); err != nil {
		return err
	}
	port := 80
	for _, candidate := range siteProviders {
		if candidate.ID == provider {
			port = candidate.Port
		}
	}
	if err := atomicSiteWrite(paths[3], siteConfig(item, port, phpTarget), 0644); err != nil {
		return err
	}
	if err := atomicSiteWrite(paths[4], []byte(siteTLSBase(string(snapshots[4].data), provider, true)), snapshots[4].mode); err != nil {
		return err
	}
	if err := sm.test(ctx, provider); err != nil {
		return err
	}
	if sm.isRunning(ctx, provider) {
		if err := sm.reload(ctx, provider); err != nil {
			return err
		}
	} else if err := sm.start(ctx, provider); err != nil {
		return err
	}
	changed = false
	return nil
}

// markACME 把站点标记成「证书由面板在线签发」，自动续期只认这类站点。
func (sm *siteManager) markACME(provider, id string) error {
	sm.mu.Lock()
	defer sm.mu.Unlock()
	item, err := sm.read(provider, id)
	if err != nil {
		return err
	}
	item.TLSType = "acme"
	data, err := json.MarshalIndent(item, "", "  ")
	if err != nil {
		return err
	}
	return atomicSiteWrite(sm.metaPath(provider, id), append(data, '\n'), 0644)
}
