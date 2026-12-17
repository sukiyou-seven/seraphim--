package main

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/json"
	"encoding/pem"
	"errors"
	"math/big"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

// stubSiteRuntime 让测试不必真的创建系统账户，也不必碰 systemd：
// 站点与项目的运行身份是共享账户，这里把它指向当前进程即可。
func stubSiteRuntime(sites *siteManager) {
	sites.ensureUser = func() (int, int, error) { return os.Getuid(), os.Getgid(), nil }
}

func TestSitesLifecycleAcrossProviders(t *testing.T) {
	root := t.TempDir()
	software := newSoftwareManager(root)
	sites := newSiteManager(root, software)
	stubSiteRuntime(sites)
	for _, provider := range siteProviders {
		base := sites.basePath(provider.ID)
		if err := os.MkdirAll(filepath.Dir(base), 0755); err != nil {
			t.Fatal(err)
		}
		config := "http {\n}\n"
		if provider.ID == "apache" {
			config = "ServerRoot \"/tmp\"\n"
		}
		if err := os.WriteFile(base, []byte(config), 0644); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(root, "server", provider.ID, ".sera-installed"), []byte("test"), 0644); err != nil {
			t.Fatal(err)
		}
	}
	sites.test = func(context.Context, string) error { return nil }
	sites.isRunning = func(context.Context, string) bool { return true }
	sites.reload = func(context.Context, string) error { return nil }
	a := &api{token: "secret", software: software, sites: sites}
	request := func(method, path, body string, authorized bool) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		if authorized {
			r.Header.Set("Authorization", "Bearer secret")
		}
		w := httptest.NewRecorder()
		a.sitesHandler(w, r)
		return w
	}
	if got := request("GET", "/v1/sites", "", false).Code; got != 401 {
		t.Fatalf("unauthorized: %d", got)
	}
	for _, provider := range siteProviders {
		domain := provider.ID + ".example.com"
		body := `{"provider":"` + provider.ID + `","domains":["` + domain + `"],"kind":"static","enabled":true}`
		response := request("POST", "/v1/sites", body, true)
		if response.Code != 201 {
			t.Fatalf("%s create: %d %s", provider.ID, response.Code, response.Body.String())
		}
		var item site
		if err := json.Unmarshal(response.Body.Bytes(), &item); err != nil {
			t.Fatal(err)
		}
		if item.ID != domain || item.Root != filepath.Join(root, "web", provider.ID, domain) {
			t.Fatalf("item: %+v", item)
		}
		if err := os.WriteFile(filepath.Join(item.Root, "index.html"), []byte("keep"), 0644); err != nil {
			t.Fatal(err)
		}
		conf, err := os.ReadFile(sites.confPath(provider.ID, domain))
		if err != nil || !strings.Contains(string(conf), domain) {
			t.Fatalf("config: %s %v", conf, err)
		}
		base, _ := os.ReadFile(sites.basePath(provider.ID))
		if !strings.Contains(string(base), filepath.Join(root, "sites", provider.ID, "*.conf")) {
			t.Fatalf("include missing: %s", base)
		}
		update := request("PUT", "/v1/sites/"+provider.ID+"/"+domain, `{"domains":["`+domain+`"],"kind":"proxy","upstream":"http://127.0.0.1:3000","enabled":true}`, true)
		if update.Code != 204 {
			t.Fatalf("%s update: %d %s", provider.ID, update.Code, update.Body.String())
		}
		conf, _ = os.ReadFile(sites.confPath(provider.ID, domain))
		if !strings.Contains(string(conf), "127.0.0.1:3000") {
			t.Fatalf("proxy missing: %s", conf)
		}
		if got := request("POST", "/v1/sites", body, true).Code; got != 409 {
			t.Fatalf("duplicate accepted: %d", got)
		}
		disable := request("PUT", "/v1/sites/"+provider.ID+"/"+domain, `{"domains":["`+domain+`"],"kind":"static","enabled":false}`, true)
		if disable.Code != 204 {
			t.Fatalf("disable: %d %s", disable.Code, disable.Body.String())
		}
		if _, err := os.Stat(sites.confPath(provider.ID, domain)); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("disabled config remains: %v", err)
		}
		if got := request("DELETE", "/v1/sites/"+provider.ID+"/"+domain, "", true).Code; got != 204 {
			t.Fatalf("delete: %d", got)
		}
		if data, err := os.ReadFile(filepath.Join(item.Root, "index.html")); err != nil || string(data) != "keep" {
			t.Fatalf("content lost: %s %v", data, err)
		}
	}
	for _, domain := range []string{"bad;name.com", "../evil", "with space.com"} {
		body := `{"provider":"nginx","domains":["` + domain + `"],"kind":"static","enabled":true}`
		if got := request("POST", "/v1/sites", body, true).Code; got != 400 {
			t.Fatalf("invalid domain %q: %d", domain, got)
		}
	}
	listing := request("GET", "/v1/sites", "", true)
	var result siteListing
	if err := json.Unmarshal(listing.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if len(result.Items) != 0 || len(result.Providers) != 3 {
		t.Fatalf("listing: %+v", result)
	}
}

func TestSitesRollbackAndSymlink(t *testing.T) {
	root := t.TempDir()
	software := newSoftwareManager(root)
	sites := newSiteManager(root, software)
	stubSiteRuntime(sites)
	base := sites.basePath("nginx")
	if err := os.MkdirAll(filepath.Dir(base), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(base, []byte("http {\n}\n"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "server/nginx/.sera-installed"), []byte("test"), 0644); err != nil {
		t.Fatal(err)
	}
	sites.test = func(context.Context, string) error { return nil }
	sites.isRunning = func(context.Context, string) bool { return false }
	starts := 0
	sites.start = func(context.Context, string) error { starts++; return nil }
	item := site{ID: "example.com", Provider: "nginx", Domains: []string{"example.com"}, Kind: "static", Root: filepath.Join(root, "web/nginx/example.com"), Enabled: true}
	if _, err := sites.apply(item, false, true); err != nil {
		t.Fatal(err)
	}
	if starts != 1 {
		t.Fatalf("enabled website did not start Nginx: %d", starts)
	}
	before, _ := os.ReadFile(sites.confPath("nginx", item.ID))
	sites.test = func(context.Context, string) error { return errors.New("syntax rejected") }
	item.Domains = []string{"changed.example.com"}
	if _, err := sites.apply(item, false, false); err == nil {
		t.Fatal("invalid config accepted")
	}
	after, _ := os.ReadFile(sites.confPath("nginx", item.ID))
	if string(after) != string(before) {
		t.Fatal("config not rolled back")
	}
	saved, err := sites.read("nginx", item.ID)
	if err != nil || saved.Domains[0] != "example.com" {
		t.Fatalf("metadata not rolled back: %+v %v", saved, err)
	}
	link := filepath.Join(root, "web/nginx/linked.example.com")
	if err := os.Symlink(t.TempDir(), link); err != nil {
		t.Fatal(err)
	}
	item.ID = "linked.example.com"
	item.Domains = []string{item.ID}
	item.Root = link
	if _, err := sites.apply(item, false, true); err == nil {
		t.Fatal("symlink root accepted")
	}
}

func TestPHPSitesUseInstalledFPMAndStaticSitesHidePHPSource(t *testing.T) {
	// 面板服务单元里写着 UMask=0077；这里复现同一个 umask，任何"依赖 umask 恰好
	// 是 0022"的写法都会在这个测试里暴露出来。
	previousUmask := syscall.Umask(0077)
	defer syscall.Umask(previousUmask)
	root := t.TempDir()
	sites := newSiteManager(root, newSoftwareManager(root))
	for _, provider := range siteProviders {
		base := sites.basePath(provider.ID)
		if err := os.MkdirAll(filepath.Dir(base), 0755); err != nil {
			t.Fatal(err)
		}
		config := "http {\n}\n"
		if provider.ID == "apache" {
			config = "ServerRoot \"/tmp\"\n"
		}
		if err := os.WriteFile(base, []byte(config), 0644); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(root, "server", provider.ID, ".sera-installed"), []byte("test"), 0644); err != nil {
			t.Fatal(err)
		}
	}
	legacy := filepath.Join(root, "server/php")
	if err := os.MkdirAll(legacy, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(legacy, ".sera-installed"), []byte("8.4.26\n"), 0644); err != nil {
		t.Fatal(err)
	}
	versioned := filepath.Join(legacy, "versions/8.3.35")
	if err := os.MkdirAll(versioned, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(versioned, ".sera-installed"), []byte("8.3.35\n"), 0644); err != nil {
		t.Fatal(err)
	}
	if got := sites.phpVersions(); len(got) != 2 || got[0] != "8.4.26" || got[1] != "8.3.35" {
		t.Fatalf("versions: %v", got)
	}
	sites.unitDir = t.TempDir()
	stubSiteRuntime(sites)
	sites.phpReady = func(string) bool { return true }
	active := false
	calls := []string{}
	sites.software.systemctl = func(_ context.Context, args ...string) ([]byte, error) {
		calls = append(calls, strings.Join(args, " "))
		switch args[0] {
		case "is-active":
			if active {
				return []byte("active"), nil
			}
			return []byte("inactive"), errors.New("inactive")
		case "start":
			active = true
		}
		return nil, nil
	}
	item := site{ID: "php.example.com", Provider: "nginx", Domains: []string{"php.example.com"}, Kind: "php",
		PHPVersion: "8.3.35", Root: filepath.Join(root, "web/nginx/php.example.com"), Enabled: true}
	if err := os.MkdirAll(item.Root, 0755); err != nil {
		t.Fatal(err)
	}
	if err := sites.prepareSiteRoot(item); err != nil {
		t.Fatal(err)
	}
	// 站点目录归共享运行账户所有。PHP 以同一身份运行，才是属主、才写得进自己的
	// 目录——旧实现里目录归 root，WordPress 装不了插件、上传目录也建不出来。
	rootInfo, err := os.Stat(item.Root)
	if err != nil || rootInfo.Mode().Perm() != 0750 {
		t.Fatalf("站点目录权限：%v %v", rootInfo, err)
	}
	if stat, ok := rootInfo.Sys().(*syscall.Stat_t); !ok || int(stat.Uid) != os.Getuid() || int(stat.Gid) != os.Getgid() {
		t.Fatalf("站点目录必须归共享运行账户：%v", rootInfo)
	}
	// 换 PHP 版本就是换 FPM 监听目标：版本化安装用各自前缀下的 socket，
	// 默认安装沿用安装脚本写死的 TCP 端口（老安装的兼容路径）。
	versionedTarget, err := sites.phpTarget("8.3.35")
	if err != nil || versionedTarget != "unix:"+filepath.Join(versioned, "run/php-fpm.sock") {
		t.Fatalf("版本化 PHP 目标：%q %v", versionedTarget, err)
	}
	if legacyTarget, err := sites.phpTarget("8.4.26"); err != nil || legacyTarget != "127.0.0.1:9000" {
		t.Fatalf("默认 PHP 目标：%q %v", legacyTarget, err)
	}
	if _, err := sites.phpTarget("8.2.1"); err == nil {
		t.Fatal("未安装的 PHP 版本必须被拒绝")
	}
	if err := sites.ensurePHP(context.Background(), "8.3.35"); err != nil {
		t.Fatal(err)
	}
	// 该版本自己的单元必须被拉起来，而不是面板再给每个网站建一个实例。
	for _, wanted := range []string{"is-active sera-php-8.3.35.service", "start sera-php-8.3.35.service"} {
		found := false
		for _, call := range calls {
			if call == wanted {
				found = true
			}
		}
		if !found {
			t.Fatalf("缺少 systemctl 调用 %q：%v", wanted, calls)
		}
	}
	if _, err := sites.normalize(site{Provider: "nginx", Domains: []string{"x.example.com"}, Kind: "php", PHPVersion: "8.2.1"}); err == nil {
		t.Fatal("uninstalled PHP accepted")
	}
	for _, provider := range siteProviders {
		base := site{ID: provider.ID + ".example.com", Provider: provider.ID, Domains: []string{provider.ID + ".example.com"}, Root: filepath.Join(root, "web", provider.ID, provider.ID+".example.com"), Enabled: true}
		static := base
		static.Kind = "static"
		staticConfig := string(siteConfig(static, provider.Port, ""))
		// .php 规则必须真的能命中：写成 \\.php$ 是「一个反斜杠 + 任意字符」，
		// PHP 源码会被当纯文本吐出来，静态站点的源码保护也一起失效。
		if strings.Contains(staticConfig, `\\.php$`) {
			t.Fatalf("%s escapes the php regex twice: %s", provider.ID, staticConfig)
		}
		if !strings.Contains(staticConfig, `\.php$`) {
			t.Fatalf("%s does not guard .php requests: %s", provider.ID, staticConfig)
		}
		if provider.ID == "apache" {
			if !strings.Contains(staticConfig, `<FilesMatch "\.php$">`) || !strings.Contains(staticConfig, "Require all denied") {
				t.Fatalf("%s can expose PHP source: %s", provider.ID, staticConfig)
			}
		} else if !strings.Contains(staticConfig, `location ~ \.php$`) || !strings.Contains(staticConfig, "return 404") {
			t.Fatalf("%s can expose PHP source: %s", provider.ID, staticConfig)
		}
		php := base
		php.Kind, php.PHPVersion = "php", "8.3.35"
		config := string(siteConfig(php, provider.Port, versionedTarget))
		if !strings.Contains(config, "php-fpm.sock") || !strings.Contains(config, "index.php") {
			t.Fatalf("%s PHP handler missing: %s", provider.ID, config)
		}
		if strings.Contains(config, `\\.php$`) || !strings.Contains(config, `\.php$`) {
			t.Fatalf("%s PHP handler regex is broken: %s", provider.ID, config)
		}
		if provider.ID == "apache" {
			if !strings.Contains(config, `<FilesMatch "\.php$">`) || !strings.Contains(config, `SetHandler "proxy:unix:`) {
				t.Fatalf("%s PHP handler is not wired to the site socket: %s", provider.ID, config)
			}
		} else if !strings.Contains(config, `location ~ \.php$`) || !strings.Contains(config, "fastcgi_pass unix:") {
			t.Fatalf("%s PHP handler is not wired to the site socket: %s", provider.ID, config)
		}
	}
	base := "ServerRoot \"/tmp\"\nUser seraphim-apache\nGroup seraphim-apache\nIncludeOptional " + filepath.Join(root, "sites/apache/*.conf") + "\n"
	config, err := siteInclude(base, "apache", root, true)
	if err != nil || !strings.Contains(string(config), "LoadModule proxy_fcgi_module modules/mod_proxy_fcgi.so") {
		t.Fatalf("Apache proxy_fcgi missing: %s %v", config, err)
	}
	// Apache 的 worker 必须也是共享账户，才读得到归 sera 所有的站点目录。
	if !strings.Contains(string(config), "User "+sharedAccount+"\n") || !strings.Contains(string(config), "Group "+sharedAccount+"\n") ||
		strings.Contains(string(config), "seraphim-apache") {
		t.Fatalf("Apache worker is not on the shared account: %s", config)
	}
	// 官方 httpd.conf 里 #LoadModule proxy_fcgi_module 是被注释的示例行；
	// 用 Contains 判断「已加载」会被它骗过，fcgi 处理器就永远不会被加载。
	commented := "ServerRoot \"/tmp\"\n#LoadModule proxy_module modules/mod_proxy.so\n#LoadModule proxy_http_module modules/mod_proxy_http.so\n#LoadModule proxy_fcgi_module modules/mod_proxy_fcgi.so\n"
	config, err = siteInclude(commented, "apache", root, true)
	if err != nil {
		t.Fatal(err)
	}
	for _, module := range []string{"proxy_module", "proxy_http_module", "proxy_fcgi_module"} {
		if !regexp.MustCompile(`(?m)^LoadModule ` + module + ` `).MatchString(string(config)) {
			t.Fatalf("commented %s suppressed the real LoadModule: %s", module, config)
		}
	}
	// 静态网站不需要 fcgi，但 proxy 仍然是反向代理站点所必需的。
	staticInclude, err := siteInclude(commented, "apache", root, false)
	if err != nil {
		t.Fatal(err)
	}
	if regexp.MustCompile(`(?m)^LoadModule proxy_fcgi_module `).MatchString(string(staticInclude)) {
		t.Fatalf("static site pulled in mod_proxy_fcgi: %s", staticInclude)
	}
	for _, provider := range []string{"nginx", "openresty"} {
		// 静态与 PHP 站点都要写 user 指令：worker 用系统默认账户时连站点目录都进不去。
		for _, php := range []bool{true, false} {
			config, err := siteInclude("http {\n    include "+filepath.Join(root, "sites", provider, "*.conf")+";\n}\n", provider, root, php)
			if err != nil || !strings.HasPrefix(string(config), "user "+sharedAccount+";\n") {
				t.Fatalf("%s web worker cannot reach the site root: %s %v", provider, config, err)
			}
		}
		// 已有的 user 指令要被改写，而不是再追加一行。
		config, err := siteInclude("user www-data;\nhttp {\n    include "+filepath.Join(root, "sites", provider, "*.conf")+";\n}\n", provider, root, true)
		if err != nil || strings.Contains(string(config), "www-data") || !strings.Contains(string(config), "user "+sharedAccount+";") {
			t.Fatalf("%s kept a stale worker account: %s %v", provider, config, err)
		}
	}
}

func TestLegacySiteFPMUnitsAreRemoved(t *testing.T) {
	root := t.TempDir()
	sites := newSiteManager(root, newSoftwareManager(root))
	stubSiteRuntime(sites)
	sites.unitDir = t.TempDir()
	unit := filepath.Join(sites.unitDir, "sera-php-site-old_example_com.service")
	if err := os.WriteFile(unit, []byte("[Unit]\n"), 0644); err != nil {
		t.Fatal(err)
	}
	pool := filepath.Join(root, "server", "php", "etc", "sites")
	if err := os.MkdirAll(pool, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(pool, "site-old_example_com.conf"), []byte("[www]\n"), 0640); err != nil {
		t.Fatal(err)
	}
	run := filepath.Join(root, "run", "sites", "site-old_example_com")
	if err := os.MkdirAll(run, 0750); err != nil {
		t.Fatal(err)
	}
	calls := []string{}
	sites.software.systemctl = func(_ context.Context, args ...string) ([]byte, error) {
		calls = append(calls, strings.Join(args, " "))
		return nil, nil
	}
	sites.removeLegacySiteFPM(context.Background())
	for _, path := range []string{unit, pool, run} {
		if _, err := os.Stat(path); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("上一版遗留的站点 FPM 残留未被清掉：%s %v", path, err)
		}
	}
	wanted := "disable --now sera-php-site-old_example_com.service"
	found := false
	for _, call := range calls {
		if call == wanted {
			found = true
		}
	}
	if !found {
		t.Fatalf("缺少停用调用：%v", calls)
	}
	// 没有遗留时保持安静：不该无谓地碰 systemd。
	calls = nil
	sites.removeLegacySiteFPM(context.Background())
	if len(calls) != 0 {
		t.Fatalf("没有遗留单元时不应调用 systemctl：%v", calls)
	}
}

func TestPHPSiteApplySharesOneRuntimeAccount(t *testing.T) {
	root := t.TempDir()
	software := newSoftwareManager(root)
	sites := newSiteManager(root, software)
	base := sites.basePath("nginx")
	if err := os.MkdirAll(filepath.Dir(base), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(base, []byte("http {\n}\n"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "server/nginx/.sera-installed"), []byte("test"), 0644); err != nil {
		t.Fatal(err)
	}
	prefix := filepath.Join(root, "server/php/versions/8.4.26")
	if err := os.MkdirAll(prefix, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(prefix, ".sera-installed"), []byte("8.4.26"), 0644); err != nil {
		t.Fatal(err)
	}
	sites.unitDir = t.TempDir()
	stubSiteRuntime(sites)
	sites.phpReady = func(target string) bool { return strings.HasPrefix(target, "unix:") }
	sites.test = func(context.Context, string) error { return nil }
	sites.isRunning = func(context.Context, string) bool { return true }
	reloads := 0
	sites.reload = func(context.Context, string) error { reloads++; return nil }
	sites.software.systemctl = func(context.Context, ...string) ([]byte, error) { return []byte("active"), nil }

	item := site{ID: "shop.example.com", Provider: "nginx", Domains: []string{"shop.example.com"}, Kind: "php",
		PHPVersion: "8.4.26", Root: filepath.Join(root, "web/nginx/shop.example.com"), Enabled: true}
	applied, err := sites.apply(item, false, true)
	if err != nil {
		t.Fatal(err)
	}
	if reloads != 1 {
		t.Fatalf("first save: reload=%d", reloads)
	}
	// 站点目录归共享运行账户，PHP 才是属主、才写得进去。
	rootInfo, err := os.Stat(applied.Root)
	if err != nil || rootInfo.Mode().Perm() != 0750 {
		t.Fatalf("site root permissions: %v %v", rootInfo, err)
	}
	if stat, ok := rootInfo.Sys().(*syscall.Stat_t); !ok || int(stat.Uid) != os.Getuid() || int(stat.Gid) != os.Getgid() {
		t.Fatalf("site root must belong to the shared runtime account: %v", rootInfo)
	}
	// vhost 指向该版本共享 FPM 的 socket，而不是每个网站一个实例。
	conf, err := os.ReadFile(sites.confPath("nginx", item.ID))
	if err != nil || !strings.Contains(string(conf), filepath.Join("versions", "8.4.26", "run", "php-fpm.sock")) {
		t.Fatalf("vhost does not use the versioned FPM socket: %s %v", conf, err)
	}
	// 元数据里不再有「每个网站一个账户」的字段：账户是全局那一层概念。
	if stored, err := sites.read("nginx", item.ID); err != nil || stored.Kind != "php" || stored.PHPVersion != "8.4.26" {
		t.Fatalf("stored metadata: %+v %v", stored, err)
	}

	// 再次保存只重载，不影响其他站点。
	if _, err := sites.apply(applied, false, false); err != nil {
		t.Fatal(err)
	}
	if reloads != 2 {
		t.Fatalf("second save: reload=%d", reloads)
	}

	// 改成静态站点：站点目录保留，仍然归共享账户，不产生任何遗留单元。
	static := applied
	static.Kind, static.PHPVersion = "static", ""
	if _, err := sites.apply(static, false, false); err != nil {
		t.Fatal(err)
	}
	stored, err := sites.read("nginx", item.ID)
	if err != nil || stored.Kind != "static" {
		t.Fatalf("metadata after downgrade: %+v %v", stored, err)
	}
	if entries, err := os.ReadDir(sites.unitDir); err != nil || len(entries) != 0 {
		t.Fatalf("面板不应为网站建立 FPM 单元：%v %v", entries, err)
	}
	if info, err := os.Stat(applied.Root); err != nil || !info.IsDir() {
		t.Fatalf("site content lost: %v %v", info, err)
	}
}

// 站点配置编辑：改完之后，任何一次「编辑网站」都不许把人工内容冲掉，
// 只有显式「恢复自动生成」才回到模板。
func TestSiteConfigEditingKeepsManualContent(t *testing.T) {
	root := t.TempDir()
	software := newSoftwareManager(root)
	sites := newSiteManager(root, software)
	stubSiteRuntime(sites)
	base := sites.basePath("nginx")
	if err := os.MkdirAll(filepath.Dir(base), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(base, []byte("http {\n}\n"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "server", "nginx", ".sera-installed"), []byte("test"), 0644); err != nil {
		t.Fatal(err)
	}
	sites.test = func(context.Context, string) error { return nil }
	sites.isRunning = func(context.Context, string) bool { return true }
	sites.reload = func(context.Context, string) error { return nil }
	a := &api{token: "secret", software: software, sites: sites}
	request := func(method, path, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Header.Set("Authorization", "Bearer secret")
		w := httptest.NewRecorder()
		a.sitesHandler(w, r)
		return w
	}
	const domain = "custom.example.com"
	if got := request("POST", "/v1/sites", `{"provider":"nginx","domains":["`+domain+`"],"kind":"static","enabled":true}`).Code; got != 201 {
		t.Fatalf("create: %d", got)
	}
	configPath := sites.confPath("nginx", domain)
	document := func(method, path, body string) (siteConfigDocument, int) {
		response := request(method, path, body)
		var doc siteConfigDocument
		if response.Code == 200 {
			if err := json.Unmarshal(response.Body.Bytes(), &doc); err != nil {
				t.Fatalf("decode: %v (%s)", err, response.Body.String())
			}
		}
		return doc, response.Code
	}
	original, code := document("GET", "/v1/sites/nginx/"+domain+"/config", "")
	if code != 200 || !strings.Contains(original.Content, "server {") || original.Custom || !original.Editable {
		t.Fatalf("initial document: %+v code=%d", original, code)
	}
	if original.Path != configPath {
		t.Fatalf("path: %s != %s", original.Path, configPath)
	}

	manual := "# 人工维护\nserver {\n    listen 80;\n    server_name " + domain + ";\n    client_max_body_size 64m;\n}\n"
	edited, code := document("PUT", "/v1/sites/nginx/"+domain+"/config", `{"content":`+strconv.Quote(manual)+`}`)
	if code != 200 || !edited.Custom {
		t.Fatalf("edit: %+v code=%d", edited, code)
	}
	if data, err := os.ReadFile(configPath); err != nil || string(data) != manual {
		t.Fatalf("config on disk: %s %v", data, err)
	}
	stored, err := sites.read("nginx", domain)
	if err != nil || !stored.CustomConf {
		t.Fatalf("metadata flag: %+v %v", stored, err)
	}

	// 改网站设置（类型换成反向代理）不能覆盖人工内容。
	if got := request("PUT", "/v1/sites/nginx/"+domain,
		`{"domains":["`+domain+`"],"kind":"proxy","upstream":"http://127.0.0.1:9000","enabled":true}`).Code; got != 204 {
		t.Fatalf("update site: %d", got)
	}
	if data, err := os.ReadFile(configPath); err != nil || string(data) != manual {
		t.Fatalf("manual config overwritten: %s %v", data, err)
	}

	// 保存失败（语法检查不过）要回滚，并且不能把站点标成人工维护。
	sites.test = func(context.Context, string) error { return errors.New("nginx: unexpected end of file") }
	if got := request("PUT", "/v1/sites/nginx/"+domain+"/config", `{"content":"server { broken"}`).Code; got != 409 {
		t.Fatalf("broken config accepted: %d", got)
	}
	if data, err := os.ReadFile(configPath); err != nil || string(data) != manual {
		t.Fatalf("failed save not rolled back: %s %v", data, err)
	}
	sites.test = func(context.Context, string) error { return nil }

	// 显式恢复自动生成：回到模板，标记清除。
	reset, code := document("POST", "/v1/sites/nginx/"+domain+"/config/reset", "")
	if code != 200 || reset.Custom || !strings.Contains(reset.Content, "proxy_pass http://127.0.0.1:9000") {
		t.Fatalf("reset: %+v code=%d", reset, code)
	}

	// 停用的网站没有配置文件，写入要明确拒绝。
	if got := request("PUT", "/v1/sites/nginx/"+domain,
		`{"domains":["`+domain+`"],"kind":"proxy","upstream":"http://127.0.0.1:9000","enabled":false}`).Code; got != 204 {
		t.Fatalf("disable: %d", got)
	}
	if _, code := document("PUT", "/v1/sites/nginx/"+domain+"/config", `{"content":"server { }"}`); code != 409 {
		t.Fatalf("disabled site accepted config: %d", code)
	}
	if got := request("PUT", "/v1/sites/nginx/"+domain+"/config", `{"content":"   "}`).Code; got != 409 {
		t.Fatalf("empty config accepted: %d", got)
	}
	if got := request("GET", "/v1/sites/nginx/missing.example.com/config", "").Code; got != 404 {
		t.Fatalf("missing site: %d", got)
	}

	// 停用会删掉配置文件，重新启用时按模板重建，「人工维护」标记也要跟着清掉。
	if got := request("PUT", "/v1/sites/nginx/"+domain,
		`{"domains":["`+domain+`"],"kind":"proxy","upstream":"http://127.0.0.1:9000","enabled":true}`).Code; got != 204 {
		t.Fatalf("re-enable: %d", got)
	}
	reenabled, code := document("GET", "/v1/sites/nginx/"+domain+"/config", "")
	if code != 200 || reenabled.Custom || !strings.Contains(reenabled.Content, "proxy_pass") {
		t.Fatalf("re-enabled document: %+v code=%d", reenabled, code)
	}
}

// 自定义标签：只是给人看的名字，改名不该惊动 Web 服务；
// 老客户端不传 label 的补丁不能把标签冲掉，传空串才是显式清除。
func TestSiteLabelIsMetadataOnly(t *testing.T) {
	root := t.TempDir()
	software := newSoftwareManager(root)
	sites := newSiteManager(root, software)
	stubSiteRuntime(sites)
	base := sites.basePath("nginx")
	if err := os.MkdirAll(filepath.Dir(base), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(base, []byte("http {\n}\n"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "server", "nginx", ".sera-installed"), []byte("test"), 0644); err != nil {
		t.Fatal(err)
	}
	sites.test = func(context.Context, string) error { return nil }
	sites.isRunning = func(context.Context, string) bool { return true }
	reloads := 0
	sites.reload = func(context.Context, string) error { reloads++; return nil }
	a := &api{token: "secret", software: software, sites: sites}
	request := func(method, path, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Header.Set("Authorization", "Bearer secret")
		w := httptest.NewRecorder()
		a.sitesHandler(w, r)
		return w
	}
	const domain = "label.example.com"
	created := request("POST", "/v1/sites",
		`{"provider":"nginx","domains":["`+domain+`"],"kind":"static","label":"  客户商城  ","enabled":true}`)
	if created.Code != 201 {
		t.Fatalf("create: %d %s", created.Code, created.Body.String())
	}
	var item site
	if err := json.Unmarshal(created.Body.Bytes(), &item); err != nil {
		t.Fatal(err)
	}
	if item.Label != "客户商城" {
		t.Fatalf("label not trimmed: %q", item.Label)
	}
	configPath := sites.confPath("nginx", domain)
	before, err := os.ReadFile(configPath)
	if err != nil {
		t.Fatal(err)
	}
	reloads = 0

	// 只改标签：配置文件和 Web 服务都不该被碰。
	if got := request("PUT", "/v1/sites/nginx/"+domain,
		`{"domains":["`+domain+`"],"kind":"static","label":"商城（测试）","enabled":true}`).Code; got != 204 {
		t.Fatalf("rename: %d", got)
	}
	if reloads != 0 {
		t.Fatalf("rename reloaded the web server %d times", reloads)
	}
	if after, err := os.ReadFile(configPath); err != nil || string(after) != string(before) {
		t.Fatalf("rename touched the config: %v", err)
	}
	if stored, err := sites.read("nginx", domain); err != nil || stored.Label != "商城（测试）" {
		t.Fatalf("label not stored: %+v %v", stored, err)
	}

	// 老客户端不带 label 的补丁：保持原标签。
	if got := request("PUT", "/v1/sites/nginx/"+domain,
		`{"domains":["`+domain+`"],"kind":"static","enabled":true}`).Code; got != 204 {
		t.Fatalf("patch: %d", got)
	}
	if stored, err := sites.read("nginx", domain); err != nil || stored.Label != "商城（测试）" {
		t.Fatalf("label lost on patch: %+v %v", stored, err)
	}

	// 显式传空串：清除标签。
	if got := request("PUT", "/v1/sites/nginx/"+domain,
		`{"domains":["`+domain+`"],"kind":"static","label":"","enabled":true}`).Code; got != 204 {
		t.Fatalf("clear: %d", got)
	}
	if stored, err := sites.read("nginx", domain); err != nil || stored.Label != "" {
		t.Fatalf("label not cleared: %+v %v", stored, err)
	}

	// 太长的标签要被拒绝，而不是截断。
	long := strings.Repeat("标", 41)
	if got := request("PUT", "/v1/sites/nginx/"+domain,
		`{"domains":["`+domain+`"],"kind":"static","label":"`+long+`","enabled":true}`).Code; got != 400 {
		t.Fatalf("long label accepted: %d", got)
	}
}

func newSiteTestServer(t *testing.T) (*siteManager, *api) {
	t.Helper()
	root := t.TempDir()
	software := newSoftwareManager(root)
	sites := newSiteManager(root, software)
	stubSiteRuntime(sites)
	for _, provider := range siteProviders {
		base := sites.basePath(provider.ID)
		if err := os.MkdirAll(filepath.Dir(base), 0755); err != nil {
			t.Fatal(err)
		}
		config := "http {\n}\n"
		if provider.ID == "apache" {
			config = "ServerRoot \"/tmp\"\n"
		}
		if err := os.WriteFile(base, []byte(config), 0644); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(root, "server", provider.ID, ".sera-installed"), []byte("test"), 0644); err != nil {
			t.Fatal(err)
		}
	}
	sites.test = func(context.Context, string) error { return nil }
	sites.isRunning = func(context.Context, string) bool { return true }
	sites.reload = func(context.Context, string) error { return nil }
	return sites, &api{token: "secret", software: software, sites: sites}
}

func siteRequest(a *api, method, path, body string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Header.Set("Authorization", "Bearer secret")
	w := httptest.NewRecorder()
	a.sitesHandler(w, r)
	return w
}

// writeTestCertificate 生成一张覆盖 pattern 的自签证书。通配符用
// "*.geo.example.com"，与发布方 acme.sh 产出的 fullchain + key 结构一致。
func writeTestCertificate(t *testing.T, dir, pattern string) (string, string) {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	template := x509.Certificate{
		SerialNumber: big.NewInt(1),
		Subject:      pkix.Name{CommonName: pattern},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().Add(24 * time.Hour),
		KeyUsage:     x509.KeyUsageDigitalSignature | x509.KeyUsageKeyEncipherment,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		DNSNames:     []string{pattern},
	}
	der, err := x509.CreateCertificate(rand.Reader, &template, &template, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	keyDER, err := x509.MarshalECPrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}
	certPath := filepath.Join(dir, "fullchain.pem")
	keyPath := filepath.Join(dir, "privkey.pem")
	if err := os.WriteFile(certPath, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(keyPath, pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: keyDER}), 0600); err != nil {
		t.Fatal(err)
	}
	return certPath, keyPath
}

func TestPublishSiteWildcardWithExternalCertificate(t *testing.T) {
	sites, a := newSiteTestServer(t)
	certPath, keyPath := writeTestCertificate(t, t.TempDir(), "*.geo.example.com")
	body := `{"provider":"nginx","domains":["*.geo.example.com"],"kind":"proxy",` +
		`"upstream":"http://127.0.0.1:32500","label":"GEO 站点",` +
		`"certificate_path":"` + certPath + `","key_path":"` + keyPath + `"}`
	// 没有传 enabled：发布接口应默认启用，而不是把站点建出来就停用。
	response := siteRequest(a, "POST", "/v1/sites/publish", body)
	if response.Code != 201 {
		t.Fatalf("publish: %d %s", response.Code, response.Body.String())
	}
	var item site
	if err := json.Unmarshal(response.Body.Bytes(), &item); err != nil {
		t.Fatal(err)
	}
	if item.ID != "geo.example.com" {
		t.Fatalf("id should drop the wildcard: %+v", item)
	}
	if !item.Enabled || !item.TLS || item.CertificatePath != certPath || item.KeyPath != keyPath {
		t.Fatalf("publish result: %+v", item)
	}
	conf, err := os.ReadFile(sites.confPath("nginx", item.ID))
	if err != nil {
		t.Fatal(err)
	}
	for _, wanted := range []string{
		"server_name *.geo.example.com;",
		"ssl_certificate " + certPath + ";",
		"ssl_certificate_key " + keyPath + ";",
		"proxy_pass http://127.0.0.1:32500;",
	} {
		if !strings.Contains(string(conf), wanted) {
			t.Fatalf("config missing %q: %s", wanted, conf)
		}
	}

	// 同一组域名再次发布：更新而不是 409，且证书和标签不被冲掉。
	response = siteRequest(a, "POST", "/v1/sites/publish", strings.Replace(body, "32500", "32501", 1))
	if response.Code != 200 {
		t.Fatalf("republish: %d %s", response.Code, response.Body.String())
	}
	stored, err := sites.read("nginx", "geo.example.com")
	if err != nil {
		t.Fatal(err)
	}
	if stored.Label != "GEO 站点" || stored.CertificatePath != certPath || !stored.TLS {
		t.Fatalf("republish lost settings: %+v", stored)
	}
	conf, _ = os.ReadFile(sites.confPath("nginx", "geo.example.com"))
	if !strings.Contains(string(conf), "127.0.0.1:32501") {
		t.Fatalf("republish did not update config: %s", conf)
	}

	// 列表要在，且外部证书的到期域名能被读出来。
	listing, err := sites.list()
	if err != nil {
		t.Fatal(err)
	}
	if len(listing.Items) != 1 {
		t.Fatalf("listing: %+v", listing.Items)
	}
	if len(listing.Items[0].TLSDomains) != 1 || listing.Items[0].TLSDomains[0] != "*.geo.example.com" {
		t.Fatalf("certificate not described: %+v", listing.Items[0])
	}

	// 删站点只删面板的元数据和 vhost，不能连发布方的证书目录一起删。
	if got := siteRequest(a, "DELETE", "/v1/sites/nginx/geo.example.com", "").Code; got != 204 {
		t.Fatalf("delete: %d", got)
	}
	if _, err := os.Stat(certPath); err != nil {
		t.Fatalf("external certificate was removed: %v", err)
	}
}

func TestPublishSiteRejectsBadCertificateAndIDConflict(t *testing.T) {
	_, a := newSiteTestServer(t)
	otherCert, otherKey := writeTestCertificate(t, t.TempDir(), "*.other.example.com")
	body := `{"provider":"nginx","domains":["*.geo.example.com"],"kind":"proxy",` +
		`"upstream":"http://127.0.0.1:32500",` +
		`"certificate_path":"` + otherCert + `","key_path":"` + otherKey + `"}`
	if got := siteRequest(a, "POST", "/v1/sites/publish", body).Code; got != 400 {
		t.Fatalf("certificate for another domain accepted: %d", got)
	}
	body = `{"provider":"nginx","domains":["*.geo.example.com"],"kind":"proxy",` +
		`"upstream":"http://127.0.0.1:32500",` +
		`"certificate_path":"/no/such/fullchain.pem","key_path":"/no/such/privkey.pem"}`
	if got := siteRequest(a, "POST", "/v1/sites/publish", body).Code; got != 400 {
		t.Fatalf("missing certificate accepted: %d", got)
	}

	// 普通站点和泛域名站点去掉 "*." 后 ID 相同：不能让发布悄悄接管另一个站。
	if got := siteRequest(a, "POST", "/v1/sites",
		`{"provider":"nginx","domains":["geo.example.com"],"kind":"proxy","upstream":"http://127.0.0.1:32500","enabled":true}`).Code; got != 201 {
		t.Fatalf("create plain site: %d", got)
	}
	if got := siteRequest(a, "POST", "/v1/sites/publish",
		`{"provider":"nginx","domains":["*.geo.example.com"],"kind":"proxy","upstream":"http://127.0.0.1:32500"}`).Code; got != 409 {
		t.Fatalf("wildcard took over the same id: %d", got)
	}
}

func TestSitePatternAndID(t *testing.T) {
	for _, domain := range []string{"example.com", "*.example.com", "a-b.example.com"} {
		if !validSitePattern(domain) {
			t.Fatalf("valid pattern rejected: %q", domain)
		}
	}
	for _, domain := range []string{"", "*", "*.", "*example.com", "**.example.com", "x.*.com", "with space.com", "bad;name.com"} {
		if validSitePattern(domain) {
			t.Fatalf("invalid pattern accepted: %q", domain)
		}
	}
	if got := siteID([]string{"*.geo.example.com"}); got != "geo.example.com" {
		t.Fatalf("wildcard id: %q", got)
	}
	if got := siteID([]string{"example.com"}); got != "example.com" {
		t.Fatalf("plain id: %q", got)
	}
}

func TestEnsureSiteRootAllowsOnlyManagedWebSymlink(t *testing.T) {
	root := t.TempDir()
	data := t.TempDir()
	if err := os.MkdirAll(filepath.Join(data, "web"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(data, "web"), filepath.Join(root, "web")); err != nil {
		t.Fatal(err)
	}
	if err := ensureSiteRoot(root, "nginx", "example.com"); err != nil {
		t.Fatalf("data-root web symlink rejected: %v", err)
	}
	if info, err := os.Stat(filepath.Join(data, "web/nginx/example.com")); err != nil || !info.IsDir() {
		t.Fatalf("site root not created under data dir: %v %v", info, err)
	}

	// 只有 web 这一层可以是数据盘链接；provider 目录是符号链接仍然要拒绝。
	other := t.TempDir()
	root2 := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root2, "web"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(other, filepath.Join(root2, "web/nginx")); err != nil {
		t.Fatal(err)
	}
	if err := ensureSiteRoot(root2, "nginx", "example.com"); err == nil {
		t.Fatal("provider symlink accepted")
	}
}

func TestStaticSiteCreatesUnderDataRootSymlink(t *testing.T) {
	root := t.TempDir()
	data := t.TempDir()
	if err := os.MkdirAll(filepath.Join(data, "web"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(data, "web"), filepath.Join(root, "web")); err != nil {
		t.Fatal(err)
	}

	software := newSoftwareManager(root)
	sites := newSiteManager(root, software)
	stubSiteRuntime(sites)
	base := sites.basePath("nginx")
	if err := os.MkdirAll(filepath.Dir(base), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(base, []byte("http {\n}\n"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "server/nginx/.sera-installed"), []byte("test"), 0644); err != nil {
		t.Fatal(err)
	}
	sites.test = func(context.Context, string) error { return nil }
	sites.isRunning = func(context.Context, string) bool { return true }
	sites.reload = func(context.Context, string) error { return nil }

	item := site{
		ID: "static.example.com", Provider: "nginx",
		Domains: []string{"static.example.com"}, Kind: "static",
		Root: filepath.Join(root, "web/nginx/static.example.com"), Enabled: true,
	}
	if _, err := sites.apply(item, false, true); err != nil {
		t.Fatalf("static site with data-root symlink: %v", err)
	}
	if info, err := os.Stat(filepath.Join(data, "web/nginx/static.example.com")); err != nil || !info.IsDir() {
		t.Fatalf("site root not created under data dir: %v %v", info, err)
	}
	conf, err := os.ReadFile(sites.confPath("nginx", item.ID))
	if err != nil || !strings.Contains(string(conf), "static.example.com") {
		t.Fatalf("config not written: %s %v", conf, err)
	}
}

func TestSitePatchUpdatesOnlyProvidedFields(t *testing.T) {
	sites, a := newSiteTestServer(t)
	domain := "patch.example.com"
	create := `{"provider":"nginx","domains":["` + domain + `"],"kind":"static","label":"旧标签","enabled":true}`
	if got := siteRequest(a, "POST", "/v1/sites", create).Code; got != 201 {
		t.Fatalf("create: %d", got)
	}
	confPath := sites.confPath("nginx", domain)
	before, err := os.ReadFile(confPath)
	if err != nil {
		t.Fatal(err)
	}

	// 只改标签：其他字段保持，配置和 Web 服务都不该被碰。
	if got := siteRequest(a, "PATCH", "/v1/sites/nginx/"+domain, `{"label":"新标签"}`).Code; got != 204 {
		t.Fatalf("patch label: %d", got)
	}
	stored, err := sites.read("nginx", domain)
	if err != nil || stored.Label != "新标签" || stored.Kind != "static" || !stored.Enabled {
		t.Fatalf("label patch: %+v %v", stored, err)
	}
	after, _ := os.ReadFile(confPath)
	if string(after) != string(before) {
		t.Fatal("label-only patch rewrote config")
	}

	// 停用：不传 domains/kind，沿用原来的设置并删掉 vhost。
	if got := siteRequest(a, "PATCH", "/v1/sites/nginx/"+domain, `{"enabled":false}`).Code; got != 204 {
		t.Fatalf("patch disable: %d", got)
	}
	if _, err := os.Stat(confPath); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("disabled config remains: %v", err)
	}
	stored, err = sites.read("nginx", domain)
	if err != nil || stored.Enabled || !sameDomains(stored.Domains, []string{domain}) {
		t.Fatalf("disable patch lost domains: %+v %v", stored, err)
	}

	// 改成反代并启用：只覆盖 kind/upstream/enabled。
	if got := siteRequest(a, "PATCH", "/v1/sites/nginx/"+domain,
		`{"kind":"proxy","upstream":"http://127.0.0.1:32501","enabled":true}`).Code; got != 204 {
		t.Fatalf("patch proxy: %d", got)
	}
	conf, _ := os.ReadFile(confPath)
	if !strings.Contains(string(conf), "127.0.0.1:32501") {
		t.Fatalf("proxy config: %s", conf)
	}
	stored, _ = sites.read("nginx", domain)
	if stored.Kind != "proxy" || stored.Label != "新标签" {
		t.Fatalf("proxy patch lost label: %+v", stored)
	}

	// 空 patch 不写配置、不报错。
	emptyBefore, _ := os.ReadFile(confPath)
	if got := siteRequest(a, "PATCH", "/v1/sites/nginx/"+domain, `{}`).Code; got != 204 {
		t.Fatalf("empty patch: %d", got)
	}
	emptyAfter, _ := os.ReadFile(confPath)
	if string(emptyAfter) != string(emptyBefore) {
		t.Fatal("empty patch rewrote config")
	}
}

func TestStaticSiteServesExtensionlessHTML(t *testing.T) {
	item := site{
		ID: "example.com", Provider: "nginx",
		Domains: []string{"example.com"}, Kind: "static",
		Root: "/www/seraphim/web/nginx/example.com",
	}
	config := string(siteConfig(item, 80, ""))
	// 发布端生成的链接是 /insights/{id}，文件是 insights/{id}.html；
	// 少了 $uri.html，点击文章链接会直接 404。
	if !strings.Contains(config, "try_files $uri $uri/ $uri.html =404;") {
		t.Fatalf("static config lacks extensionless html fallback: %s", config)
	}
}

func TestSiteConfigIncludesNginxUploadDefaults(t *testing.T) {
	for _, provider := range siteProviders {
		item := site{
			ID: "example.com", Provider: provider.ID,
			Domains: []string{"example.com"}, Kind: "proxy",
			Upstream: "http://127.0.0.1:3000",
			Root:     "/www/seraphim/web/" + provider.ID + "/example.com",
		}
		config := string(siteConfig(item, provider.Port, ""))
		if provider.ID == "apache" {
			if strings.Contains(config, "client_max_body_size") || strings.Contains(config, "proxy_max_temp_file_size") {
				t.Fatalf("apache config contains nginx directive: %s", config)
			}
			continue
		}
		for _, wanted := range []string{
			"client_max_body_size 64m;",
			"proxy_max_temp_file_size 0;",
		} {
			if !strings.Contains(config, wanted) {
				t.Fatalf("%s config missing %q: %s", provider.ID, wanted, config)
			}
		}
	}
}

type fakeIssuer struct {
	certificate string
	key         string
	err         error
	calls       int
	webroot     string
	email       string
}

func (f *fakeIssuer) Issue(_ context.Context, _ []string, webroot, email string, _ bool) (string, string, error) {
	f.calls++
	f.webroot = webroot
	f.email = email
	return f.certificate, f.key, f.err
}

func TestSiteConfigUsesDocumentRoot(t *testing.T) {
	item := site{
		ID: "example.com", Provider: "nginx",
		Domains: []string{"example.com"}, Kind: "static",
		Root:         "/www/seraphim/web/nginx/example.com",
		DocumentRoot: "/data/seraphim/projects/demo/site",
	}
	config := string(siteConfig(item, 80, ""))
	if !strings.Contains(config, "root /data/seraphim/projects/demo/site;") {
		t.Fatalf("document root missing: %s", config)
	}
	if strings.Contains(config, "root /www/seraphim/web/nginx/example.com;") {
		t.Fatalf("standard root still used: %s", config)
	}
}

func TestPublishStaticSiteWithHTTP01Certificate(t *testing.T) {
	sites, a := newSiteTestServer(t)
	documentRoot := filepath.Join(sites.root, "projects", "demo")
	if err := os.MkdirAll(documentRoot, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(documentRoot, "index.html"), []byte("hello"), 0644); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"robots.txt", "sitemap.xml", "llms.txt"} {
		if err := os.WriteFile(filepath.Join(documentRoot, name), []byte("ok"), 0644); err != nil {
			t.Fatal(err)
		}
	}
	certPath, keyPath := writeTestCertificate(t, t.TempDir(), "static.example.com")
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

	body := `{"provider":"nginx","domains":["static.example.com"],` +
		`"document_root":"` + documentRoot + `","email":"ops@example.com","label":"静态站"}`
	response := siteRequest(a, "POST", "/v1/sites/publish-static", body)
	if response.Code != 201 {
		t.Fatalf("publish static: %d %s", response.Code, response.Body.String())
	}
	var result publishStaticResult
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if result.Site.ID != "static.example.com" || result.Site.DocumentRoot != documentRoot {
		t.Fatalf("site: %+v", result.Site)
	}
	resolvedRoot, err := filepath.EvalSymlinks(documentRoot)
	if err != nil {
		t.Fatal(err)
	}
	if result.ResolvedDocumentRoot != resolvedRoot {
		t.Fatalf("resolved document root: %q, want %q", result.ResolvedDocumentRoot, resolvedRoot)
	}
	if result.Site.ResolvedDocumentRoot != resolvedRoot {
		t.Fatalf("site resolved root: %q, want %q", result.Site.ResolvedDocumentRoot, resolvedRoot)
	}
	if !result.Site.TLS || !result.CertificateIssued || result.CertificateExpiresAt == "" {
		t.Fatalf("certificate not deployed: %+v", result)
	}
	if len(result.Warnings) != 0 {
		t.Fatalf("unexpected warnings: %v", result.Warnings)
	}
	if issuer.calls != 1 || issuer.webroot != documentRoot || issuer.email != "ops@example.com" {
		t.Fatalf("issuer call: %+v", issuer)
	}
	conf, err := os.ReadFile(sites.confPath("nginx", "static.example.com"))
	if err != nil || !strings.Contains(string(conf), "root "+documentRoot+";") {
		t.Fatalf("config: %s %v", conf, err)
	}
	if _, err := os.Stat(filepath.Join(sites.root, "web/nginx/static.example.com")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("standard site root should not be created: %v", err)
	}
	writtenCert, writtenKey := siteCertificatePaths(result.Site)
	if _, err := os.Stat(writtenCert); err != nil {
		t.Fatalf("certificate: %v", err)
	}
	if _, err := os.Stat(writtenKey); err != nil {
		t.Fatalf("private key: %v", err)
	}

	// 重复发布：更新而不是 409，证书重新走一遍。
	if got := siteRequest(a, "POST", "/v1/sites/publish-static", body).Code; got != 200 {
		t.Fatalf("republish: %d", got)
	}
	if issuer.calls != 2 {
		t.Fatalf("issuer calls: %d", issuer.calls)
	}
}

func TestPublishStaticRejectsUnsafeInputs(t *testing.T) {
	sites, a := newSiteTestServer(t)
	outside := filepath.Join(sites.root, "server")
	if err := os.MkdirAll(outside, 0755); err != nil {
		t.Fatal(err)
	}
	documentRoot := filepath.Join(sites.root, "projects", "demo")
	if err := os.MkdirAll(documentRoot, 0755); err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		name string
		body string
	}{
		{"wildcard", `{"provider":"nginx","domains":["*.example.com"],"document_root":"` + documentRoot + `"}`},
		{"openresty", `{"provider":"openresty","domains":["example.com"],"document_root":"` + documentRoot + `"}`},
		{"missing root", `{"provider":"nginx","domains":["example.com"]}`},
		{"empty root", `{"provider":"nginx","domains":["example.com"],"document_root":"` + documentRoot + `"}`},
		{"outside root", `{"provider":"nginx","domains":["example.com"],"document_root":"` + outside + `"}`},
	}
	for _, tc := range cases {
		if got := siteRequest(a, "POST", "/v1/sites/publish-static", tc.body).Code; got != 400 {
			t.Fatalf("%s accepted: %d", tc.name, got)
		}
	}
}

func TestPublishStaticCertificateFailureKeepsSite(t *testing.T) {
	sites, a := newSiteTestServer(t)
	documentRoot := filepath.Join(sites.root, "projects", "demo")
	if err := os.MkdirAll(documentRoot, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(documentRoot, "index.html"), []byte("hello"), 0644); err != nil {
		t.Fatal(err)
	}
	sites.issuer = &fakeIssuer{err: errors.New("acme unavailable")}
	body := `{"provider":"nginx","domains":["static.example.com"],` +
		`"document_root":"` + documentRoot + `"}`
	if got := siteRequest(a, "POST", "/v1/sites/publish-static", body).Code; got != 502 {
		t.Fatalf("certificate failure: %d", got)
	}
	stored, err := sites.read("nginx", "static.example.com")
	if err != nil || stored.TLS || stored.DocumentRoot != documentRoot {
		t.Fatalf("site should remain HTTP: %+v %v", stored, err)
	}
	if siteCertificateExists(stored) {
		t.Fatal("certificate should not exist")
	}
	if _, err := os.Stat(filepath.Join(sites.root, "web/nginx/static.example.com")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("standard site root should not be created: %v", err)
	}
}
