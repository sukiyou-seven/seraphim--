package main

// 证书自动续期的判定逻辑 + 内置 acme.sh 的落盘，都要有测试盯着。

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"math/big"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestEnsureACMEScript(t *testing.T) {
	root := t.TempDir()
	ensureACMEScript(root)
	path := filepath.Join(root, "server/acme/acme.sh")
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("acme.sh 没有落盘：%v", err)
	}
	if string(data) != string(embeddedACMEScript) {
		t.Fatal("落盘内容与内置脚本不一致")
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o755 {
		t.Fatalf("acme.sh 权限 = %v，要 0755", info.Mode().Perm())
	}
	// 幂等：第二次调用不再重写（mtime 不变）。
	first := info.ModTime()
	ensureACMEScript(root)
	info, err = os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if !info.ModTime().Equal(first) {
		t.Fatal("ensureACMEScript 不幂等：重复调用重写了文件")
	}
}

// selfSignedPEM 生成一张自签证书并写成 PEM 文件，NotAfter 由调用方指定。
func selfSignedPEM(t *testing.T, notAfter time.Time) []byte {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	template := &x509.Certificate{
		SerialNumber: big.NewInt(1),
		Subject:      pkix.Name{CommonName: "example.com"},
		DNSNames:     []string{"example.com"},
		NotBefore:    notAfter.Add(-90 * 24 * time.Hour),
		NotAfter:     notAfter,
	}
	der, err := x509.CreateCertificate(rand.Reader, template, template, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	return pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})
}

func TestRenewalDue(t *testing.T) {
	root := t.TempDir()
	now := time.Now()
	writeCert := func(item site, notAfter time.Time) {
		certPath, _ := siteCertificatePaths(item)
		if err := os.MkdirAll(filepath.Dir(certPath), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(certPath, selfSignedPEM(t, notAfter), 0600); err != nil {
			t.Fatal(err)
		}
	}
	base := func() site {
		// Root 决定证书目录：root/sites/certificates/nginx/<id>/。
		return site{
			ID: "example.com", Provider: "nginx", Kind: "static",
			Root: filepath.Join(root, "web", "nginx", "example.com"),
			Domains: []string{"example.com"}, Enabled: true, TLS: true,
		}
	}

	if renewalDue(base(), now) {
		t.Fatal("还没发过证书（文件缺失）但标记不是 acme，不该续")
	}

	acme := base()
	acme.TLSType = "acme"
	if !renewalDue(acme, now) {
		t.Fatal("证书文件丢失且标记为 acme，应该续期")
	}

	fresh := acme
	fresh.TLSType = ""
	writeCert(fresh, now.Add(60*24*time.Hour))
	if renewalDue(acme, now) {
		t.Fatal("证书 60 天后才到期，不该续")
	}

	expiring := acme
	expiring.TLSType = ""
	writeCert(expiring, now.Add(10*24*time.Hour))
	if !renewalDue(acme, now) {
		t.Fatal("证书 10 天后到期，应该续期")
	}

	disabled := acme
	disabled.Enabled = false
	writeCert(disabled, now.Add(10*24*time.Hour))
	if renewalDue(disabled, now) {
		t.Fatal("停用站点无法通过 HTTP-01 验证，不该尝试续期")
	}

	wildcard := acme
	wildcard.Domains = []string{"*.example.com"}
	writeCert(wildcard, now.Add(10*24*time.Hour))
	if renewalDue(wildcard, now) {
		t.Fatal("泛域名签不出来，不该尝试续期")
	}

	uploaded := base()
	uploaded.TLSType = ""
	writeCert(uploaded, now.Add(10*24*time.Hour))
	if renewalDue(uploaded, now) {
		t.Fatal("上传的证书不归面板续期")
	}
}
