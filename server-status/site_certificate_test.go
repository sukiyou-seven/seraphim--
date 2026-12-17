package main

import (
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// 已有站点在线签发：issuer 收到站点域名与 webroot，签发后站点开 HTTPS。
func TestSiteCertificateACMEIssue(t *testing.T) {
	sites, a := newSiteTestServer(t)
	certPath, keyPath := writeTestCertificate(t, t.TempDir(), "demo.example.com")
	cert, err := os.ReadFile(certPath)
	if err != nil {
		t.Fatal(err)
	}
	key, err := os.ReadFile(keyPath)
	if err != nil {
		t.Fatal(err)
	}
	issuer := &fakeIssuer{certificate: string(cert), key: string(key)}
	sites.issuer = issuer

	create := siteRequest(a, "POST", "/v1/sites",
		`{"provider":"nginx","kind":"static","domains":["demo.example.com"],"enabled":true}`)
	if create.Code != http.StatusCreated {
		t.Fatalf("create site: %d %s", create.Code, create.Body.String())
	}

	response := siteRequest(a, "POST", "/v1/sites/nginx/demo.example.com/certificate",
		`{"mode":"acme","email":"ops@example.com"}`)
	if response.Code != http.StatusNoContent {
		t.Fatalf("issue: %d %s", response.Code, response.Body.String())
	}
	if issuer.calls != 1 || issuer.email != "ops@example.com" {
		t.Fatalf("issuer call: calls=%d email=%q", issuer.calls, issuer.email)
	}
	// webroot 是站点的面板管理目录。
	if !strings.HasSuffix(issuer.webroot, filepath.Join("web", "nginx", "demo.example.com")) {
		t.Fatalf("unexpected webroot: %s", issuer.webroot)
	}
	current, err := sites.read("nginx", "demo.example.com")
	if err != nil || !current.TLS {
		t.Fatalf("site tls: err=%v tls=%v", err, current.TLS)
	}
}

// 泛域名 / 非 nginx / 未启用站点直接拒绝。
func TestSiteCertificateACMERejects(t *testing.T) {
	sites, a := newSiteTestServer(t)
	sites.issuer = &fakeIssuer{}

	siteRequest(a, "POST", "/v1/sites",
		`{"provider":"nginx","kind":"static","domains":["wild.example.com"],"enabled":true}`)
	siteRequest(a, "POST", "/v1/sites",
		`{"provider":"apache","kind":"static","domains":["apache.example.com"]}`)

	// 泛域名：先建一个泛域名站点（normalize 允许），再申请。
	if response := siteRequest(a, "POST", "/v1/sites",
		`{"provider":"nginx","kind":"static","domains":["*.pan.example.com"],"enabled":true}`); response.Code != http.StatusCreated {
		t.Fatalf("wildcard create: %d %s", response.Code, response.Body.String())
	}
	response := siteRequest(a, "POST", "/v1/sites/nginx/pan.example.com/certificate", `{"mode":"acme"}`)
	if response.Code != http.StatusBadRequest || !strings.Contains(response.Body.String(), "泛域名") {
		t.Fatalf("wildcard issue: %d %s", response.Code, response.Body.String())
	}

	// 非 nginx。
	response = siteRequest(a, "POST", "/v1/sites/apache/apache.example.com/certificate", `{"mode":"acme"}`)
	if response.Code != http.StatusBadRequest || !strings.Contains(response.Body.String(), "nginx") {
		t.Fatalf("apache issue: %d %s", response.Code, response.Body.String())
	}

	// 签发失败要抛出错误。
	sites.issuer = &fakeIssuer{err: errors.New("acme unavailable")}
	response = siteRequest(a, "POST", "/v1/sites/nginx/wild.example.com/certificate", `{"mode":"acme"}`)
	if response.Code != http.StatusBadGateway || !strings.Contains(response.Body.String(), "acme unavailable") {
		t.Fatalf("issue failure: %d %s", response.Code, response.Body.String())
	}
}

// GET /certificate：返回已部署证书的详情与 PEM 原文；未部署时 tls=false。
func TestSiteCertificateView(t *testing.T) {
	_, a := newSiteTestServer(t)
	certPath, keyPath := writeTestCertificate(t, t.TempDir(), "view.example.com")
	cert, err := os.ReadFile(certPath)
	if err != nil {
		t.Fatal(err)
	}
	key, err := os.ReadFile(keyPath)
	if err != nil {
		t.Fatal(err)
	}
	if create := siteRequest(a, "POST", "/v1/sites",
		`{"provider":"nginx","kind":"static","domains":["view.example.com"],"enabled":true}`); create.Code != http.StatusCreated {
		t.Fatalf("create site: %d %s", create.Code, create.Body.String())
	}

	// 未部署：tls=false 且没有 certificate 字段。
	response := siteRequest(a, "GET", "/v1/sites/nginx/view.example.com/certificate", "")
	if response.Code != http.StatusOK {
		t.Fatalf("view before deploy: %d %s", response.Code, response.Body.String())
	}
	if strings.Contains(response.Body.String(), `"certificate"`) || strings.Contains(response.Body.String(), `"tls":true`) {
		t.Fatalf("unexpected cert before deploy: %s", response.Body.String())
	}

	// 上传部署后：返回 PEM 原文与签发者。
	if upload := siteRequest(a, "POST", "/v1/sites/nginx/view.example.com/certificate",
		`{"mode":"upload","certificate":`+quoteJSON(string(cert))+`,"private_key":`+quoteJSON(string(key))+`}`); upload.Code != http.StatusNoContent {
		t.Fatalf("upload: %d %s", upload.Code, upload.Body.String())
	}
	response = siteRequest(a, "GET", "/v1/sites/nginx/view.example.com/certificate", "")
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), "-----BEGIN CERTIFICATE-----") {
		t.Fatalf("view after deploy: %d %s", response.Code, response.Body.String())
	}
	if !strings.Contains(response.Body.String(), `"source":"panel"`) {
		t.Fatalf("source should be panel: %s", response.Body.String())
	}
}

// quoteJSON 把字符串编码成 JSON 字符串字面量（测试里拼请求体用）。
func quoteJSON(s string) string {
	data, _ := json.Marshal(s)
	return string(data)
}
