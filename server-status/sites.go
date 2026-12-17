package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

type site struct {
	ID       string `json:"id"`
	Provider string `json:"provider"`
	// Label 是用户自己起的名字，只用于在列表里认得更快；留空就只显示域名。
	Label      string   `json:"label,omitempty"`
	Domains    []string `json:"domains"`
	Kind       string   `json:"kind"`
	Upstream   string   `json:"upstream"`
	PHPVersion string   `json:"php_version,omitempty"`
	Root       string   `json:"root"`
	// DocumentRoot 允许静态站直接使用服务器上已有的网站目录（例如项目生成的
	// 静态产物）。为空时沿用 Root，也就是面板管理的 /www/seraphim/web/...。
	DocumentRoot string `json:"document_root,omitempty"`
	// ResolvedDocumentRoot 只在列表/发布响应里填充：逻辑路径经过数据盘符号
	// 链接后实际落在哪里，方便确认没有写进系统盘；不写进元数据。
	ResolvedDocumentRoot string `json:"resolved_document_root,omitempty"`
	Enabled              bool   `json:"enabled"`
	TLS                  bool   `json:"tls,omitempty"`
	// CertificatePath / KeyPath 指向面板之外的证书文件。发布方自己续期、
	// 自己保管证书时，vhost 直接引用这两个路径，面板不复制也不接管。
	// 两者必须同时提供；为空时沿用面板证书目录。
	CertificatePath string `json:"certificate_path,omitempty"`
	KeyPath         string `json:"key_path,omitempty"`
	// CustomConf 表示站点配置被人工改过：之后的元数据保存只用模板校验，
	// 不再拿模板覆盖这份文件。界面上可以随时「恢复自动生成」。
	CustomConf bool `json:"custom_conf,omitempty"`
	// TLSType = "acme" 表示证书由面板在线签发（HTTP-01），自动续期只管这类站点；
	// 上传的证书和发布方的外部证书留空，面板不替别人续期。
	TLSType string `json:"tls_type,omitempty"`
	// 下面三项只在列表接口里按已部署的证书文件填充，不写进网站元数据。
	TLSDomains   []string `json:"tls_domains,omitempty"`
	TLSExpiresAt string   `json:"tls_expires_at,omitempty"`
	TLSIssuer    string   `json:"tls_issuer,omitempty"`
}

type siteProvider struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Port      int    `json:"port"`
	Installed bool   `json:"installed"`
	Running   bool   `json:"running"`
}

type siteListing struct {
	Items       []site         `json:"items"`
	Providers   []siteProvider `json:"providers"`
	PHPVersions []string       `json:"php_versions"`
}

type siteManager struct {
	root       string
	dataRoot   string
	unitDir    string
	software   *softwareManager
	mu         sync.Mutex
	test       func(context.Context, string) error
	reload     func(context.Context, string) error
	start      func(context.Context, string) error
	phpReady   func(string) bool
	isRunning  func(context.Context, string) bool
	ensureUser func() (int, int, error)
	issuer     certificateIssuer
}

var siteProviders = []siteProvider{
	{ID: "nginx", Name: "Nginx", Port: 80},
	{ID: "apache", Name: "Apache", Port: 8082},
	{ID: "openresty", Name: "OpenResty", Port: 8083},
}
var siteLabel = regexp.MustCompile(`^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$`)

func newSiteManager(root string, software *softwareManager) *siteManager {
	sm := &siteManager{root: root, unitDir: "/etc/systemd/system", software: software,
		ensureUser: ensureSharedAccount, issuer: newACMEIssuer("", "", "")}
	sm.test = func(ctx context.Context, provider string) error {
		var binary, config string
		switch provider {
		case "nginx":
			binary, config = filepath.Join(root, "server/nginx/sbin/nginx"), filepath.Join(root, "server/nginx/conf/nginx.conf")
		case "openresty":
			binary, config = filepath.Join(root, "server/openresty/nginx/sbin/nginx"), filepath.Join(root, "server/openresty/nginx/conf/nginx.conf")
		case "apache":
			binary, config = filepath.Join(root, "server/apache/bin/httpd"), filepath.Join(root, "server/apache/conf/httpd.conf")
		}
		args := []string{"-t", "-c", config}
		if provider == "apache" {
			args = []string{"-t", "-f", config}
		}
		output, err := exec.CommandContext(ctx, binary, args...).CombinedOutput()
		if err != nil {
			return fmt.Errorf("%s 配置检查失败：%s", provider, strings.TrimSpace(string(output)))
		}
		return nil
	}
	sm.isRunning = func(ctx context.Context, provider string) bool {
		output, err := software.systemctl(ctx, "is-active", "sera-"+provider+".service")
		return err == nil && strings.TrimSpace(string(output)) == "active"
	}
	sm.reload = func(ctx context.Context, provider string) error {
		output, err := software.systemctl(ctx, "reload", "sera-"+provider+".service")
		if err != nil {
			return fmt.Errorf("%s 重载失败：%s", provider, strings.TrimSpace(string(output)))
		}
		return nil
	}
	sm.start = func(ctx context.Context, provider string) error {
		output, err := software.systemctl(ctx, "start", "sera-"+provider+".service")
		if err != nil {
			return fmt.Errorf("%s 启动失败：%s", provider, strings.TrimSpace(string(output)))
		}
		return nil
	}
	sm.phpReady = func(target string) bool {
		network := "tcp"
		if strings.HasPrefix(target, "unix:") {
			network = "unix"
			target = strings.TrimPrefix(target, "unix:")
		}
		conn, err := net.DialTimeout(network, target, 200*time.Millisecond)
		if err != nil {
			return false
		}
		_ = conn.Close()
		return true
	}
	return sm
}

func validSiteProvider(provider string) bool {
	for _, entry := range siteProviders {
		if entry.ID == provider {
			return true
		}
	}
	return false
}

func validSiteDomain(domain string) bool {
	if len(domain) == 0 || len(domain) > 253 || net.ParseIP(domain) != nil {
		return false
	}
	labels := strings.Split(domain, ".")
	for _, label := range labels {
		if !siteLabel.MatchString(label) {
			return false
		}
	}
	return true
}

// validSitePattern 允许站点域名最左侧有一个通配符（*.example.com）。
// upstream 主机名仍然用 validSiteDomain，不接受通配符。
func validSitePattern(domain string) bool {
	if strings.HasPrefix(domain, "*.") {
		return validSiteDomain(strings.TrimPrefix(domain, "*."))
	}
	return validSiteDomain(domain)
}

// siteID 把站点域名转换成稳定的站点标识。泛域名去掉 "*."，这样
// "*.geo.example.com" 对应站点文件 geo.example.com.json/.conf，
// 和现有手工配置、命令行习惯都能对上。
func siteID(domains []string) string {
	if len(domains) == 0 {
		return ""
	}
	return strings.TrimPrefix(domains[0], "*.")
}

// documentRoot 是 vhost 真正指向的目录。外部静态站可以传 DocumentRoot，
// 不传时仍是面板管理的 /www/seraphim/web/<provider>/<id>。
func documentRoot(item site) string {
	if item.DocumentRoot != "" {
		return item.DocumentRoot
	}
	return item.Root
}

func validateUpstream(raw string) error {
	target, err := url.Parse(raw)
	if err != nil || (target.Scheme != "http" && target.Scheme != "https") ||
		target.User != nil || target.Hostname() == "" || target.Path != "" && target.Path != "/" ||
		target.RawQuery != "" || target.Fragment != "" || target.Opaque != "" {
		return errors.New("反向代理地址须为 http://主机:端口 或 https://主机:端口")
	}
	host := target.Hostname()
	if net.ParseIP(host) == nil && !validSiteDomain(strings.ToLower(host)) {
		return errors.New("反向代理主机名无效")
	}
	if port := target.Port(); port != "" {
		n, err := strconv.Atoi(port)
		if err != nil || n < 1 || n > 65535 {
			return errors.New("反向代理端口无效")
		}
	}
	return nil
}

func (sm *siteManager) normalize(input site) (site, error) {
	if !validSiteProvider(input.Provider) {
		return site{}, errors.New("请选择 Nginx、Apache 或 OpenResty")
	}
	// 标签纯粹是给人看的，除了长度和换行没有别的约束。
	label := strings.TrimSpace(input.Label)
	if len([]rune(label)) > 40 {
		return site{}, errors.New("标签最多 40 个字")
	}
	if strings.ContainsAny(label, "\r\n") {
		return site{}, errors.New("标签不能换行")
	}
	input.Label = label
	if len(input.Domains) == 0 || len(input.Domains) > 20 {
		return site{}, errors.New("请填写 1 至 20 个域名")
	}
	seen := map[string]bool{}
	domains := make([]string, 0, len(input.Domains))
	for _, value := range input.Domains {
		domain := strings.ToLower(strings.TrimSpace(value))
		if !validSitePattern(domain) {
			return site{}, fmt.Errorf("域名无效：%q", value)
		}
		if !seen[domain] {
			seen[domain] = true
			domains = append(domains, domain)
		}
	}
	input.Domains = domains
	if input.Kind != "static" && input.Kind != "proxy" && input.Kind != "php" {
		return site{}, errors.New("网站类型须为静态站点、PHP 网站或反向代理")
	}
	if input.Kind == "proxy" {
		if err := validateUpstream(input.Upstream); err != nil {
			return site{}, err
		}
		input.Upstream = strings.TrimSuffix(input.Upstream, "/")
		input.PHPVersion = ""
	} else if input.Kind == "php" {
		input.Upstream = ""
		if _, err := sm.phpPrefix(input.PHPVersion); err != nil {
			return site{}, err
		}
	} else {
		input.Upstream = ""
		input.PHPVersion = ""
	}
	if input.DocumentRoot != "" {
		documentRootPath, err := sm.validateDocumentRoot(input.DocumentRoot)
		if err != nil {
			return site{}, err
		}
		input.DocumentRoot = documentRootPath
	}
	// 外部证书路径是发布方自己的文件：成对出现、能读、与私钥匹配、
	// 覆盖本站在用的全部域名。校验通过才允许写进 vhost。
	if (input.CertificatePath == "") != (input.KeyPath == "") {
		return site{}, errors.New("证书路径必须成对提供")
	}
	if input.CertificatePath != "" {
		if err := validateExternalCertificate(input.CertificatePath, input.KeyPath, input.Domains); err != nil {
			return site{}, err
		}
		input.TLS = true
	}
	return input, nil
}

func (sm *siteManager) phpVersions() []string {
	versions := map[string]bool{}
	legacy := filepath.Join(sm.root, "server/php")
	if data, err := os.ReadFile(filepath.Join(legacy, ".sera-installed")); err == nil {
		version := strings.TrimSpace(string(data))
		if versionPattern.MatchString(version) {
			versions[version] = true
		}
	}
	if entries, err := os.ReadDir(filepath.Join(legacy, "versions")); err == nil {
		for _, entry := range entries {
			if !entry.IsDir() || !versionPattern.MatchString(entry.Name()) {
				continue
			}
			if data, err := os.ReadFile(filepath.Join(legacy, "versions", entry.Name(), ".sera-installed")); err == nil && strings.TrimSpace(string(data)) == entry.Name() {
				versions[entry.Name()] = true
			}
		}
	}
	result := make([]string, 0, len(versions))
	for version := range versions {
		result = append(result, version)
	}
	sort.Sort(sort.Reverse(sort.StringSlice(result)))
	return result
}

func (sm *siteManager) siteDir(provider string) string {
	return filepath.Join(sm.root, "sites", provider)
}

// allowedDocumentRoots 只放行面板的 web 与 projects 目录。外部静态站可以
// 指向项目产物目录，但不能把 nginx 指到配置、数据库或系统目录。
func (sm *siteManager) allowedDocumentRoots() []string {
	roots := []string{
		filepath.Join(sm.root, "web"),
		filepath.Join(sm.root, "projects"),
	}
	if sm.dataRoot != "" && filepath.Clean(sm.dataRoot) != filepath.Clean(sm.root) {
		roots = append(roots,
			filepath.Join(sm.dataRoot, "web"),
			filepath.Join(sm.dataRoot, "projects"))
	}
	return roots
}

func safeDocumentRootPath(path string) bool {
	if !filepath.IsAbs(path) || filepath.Clean(path) != path {
		return false
	}
	for _, r := range path {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9':
		case r == '/' || r == '.' || r == '_' || r == '-' || r == '@' || r == '+':
		default:
			return false
		}
	}
	return true
}

// ensureDocumentRootReadable 逐级检查 nginx worker（共享账户 sera）能否
// 穿过目录并读取网站根。root 能读不代表 sera 能读，提前报错比线上 403 好。
func (sm *siteManager) ensureDocumentRootReadable(path string) error {
	uid, gid, err := sm.ensureUser()
	if err != nil {
		return nil
	}
	for current := path; ; current = filepath.Dir(current) {
		info, err := os.Stat(current)
		if err != nil {
			return err
		}
		if !info.IsDir() {
			return errors.New("网站目录路径中包含非目录")
		}
		mode := info.Mode().Perm()
		if stat, ok := info.Sys().(*syscall.Stat_t); ok {
			owner := int(stat.Uid) == uid
			group := int(stat.Gid) == gid
			if !owner && !(group && mode&0010 != 0) && mode&0001 == 0 {
				return fmt.Errorf("目录 %s 对共享账户 sera 不可遍历，请调整权限", current)
			}
			if current == path && !owner && !(group && mode&0040 != 0) && mode&0004 == 0 {
				return fmt.Errorf("网站目录 %s 对共享账户 sera 不可读，请调整权限", current)
			}
		}
		parent := filepath.Dir(current)
		if parent == current {
			break
		}
	}
	return nil
}

// validateDocumentRoot 校验外部网站目录：已存在、是目录、位于允许的
// web/projects 树下。符号链接先解析，避免借链接跳出允许范围。
func (sm *siteManager) validateDocumentRoot(raw string) (string, error) {
	raw = strings.TrimRight(strings.TrimSpace(raw), "/")
	if !safeDocumentRootPath(raw) {
		return "", errors.New("网站目录必须是规范化的绝对路径，且只能包含字母、数字、._-/@+")
	}
	resolved, err := filepath.EvalSymlinks(raw)
	if err != nil {
		return "", fmt.Errorf("网站目录不存在：%w", err)
	}
	info, err := os.Stat(resolved)
	if err != nil {
		return "", err
	}
	if !info.IsDir() {
		return "", errors.New("网站目录不是目录")
	}
	if err := sm.ensureDocumentRootReadable(resolved); err != nil {
		return "", err
	}
	for _, root := range sm.allowedDocumentRoots() {
		realRoot, err := filepath.EvalSymlinks(root)
		if err != nil {
			continue
		}
		if strings.HasPrefix(resolved, realRoot+string(os.PathSeparator)) {
			return raw, nil
		}
	}
	return "", errors.New("网站目录必须位于面板的 web 或 projects 目录下")
}
func (sm *siteManager) metaPath(provider, id string) string {
	return filepath.Join(sm.siteDir(provider), id+".json")
}
func (sm *siteManager) confPath(provider, id string) string {
	return filepath.Join(sm.siteDir(provider), id+".conf")
}
func (sm *siteManager) basePath(provider string) string {
	switch provider {
	case "nginx":
		return filepath.Join(sm.root, "server/nginx/conf/nginx.conf")
	case "openresty":
		return filepath.Join(sm.root, "server/openresty/nginx/conf/nginx.conf")
	default:
		return filepath.Join(sm.root, "server/apache/conf/httpd.conf")
	}
}
func (sm *siteManager) installed(provider string) bool {
	_, err := os.Stat(filepath.Join(sm.root, "server", provider, ".sera-installed"))
	return err == nil
}

func (sm *siteManager) list() (siteListing, error) {
	sm.mu.Lock()
	defer sm.mu.Unlock()
	result := siteListing{Items: []site{}, Providers: []siteProvider{}, PHPVersions: sm.phpVersions()}
	for _, entry := range siteProviders {
		entry.Installed = sm.installed(entry.ID)
		if entry.Installed {
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			entry.Running = sm.isRunning(ctx, entry.ID)
			cancel()
		}
		result.Providers = append(result.Providers, entry)
		files, err := os.ReadDir(sm.siteDir(entry.ID))
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return siteListing{}, err
		}
		for _, file := range files {
			if !strings.HasSuffix(file.Name(), ".json") || !file.Type().IsRegular() {
				continue
			}
			data, err := os.ReadFile(filepath.Join(sm.siteDir(entry.ID), file.Name()))
			if err != nil {
				return siteListing{}, err
			}
			var item site
			if err := json.Unmarshal(data, &item); err != nil {
				return siteListing{}, err
			}
			result.Items = append(result.Items, sm.describeRoot(sm.describeCertificate(item)))
		}
	}
	sort.Slice(result.Items, func(i, j int) bool {
		if result.Items[i].Provider != result.Items[j].Provider {
			return result.Items[i].Provider < result.Items[j].Provider
		}
		return result.Items[i].ID < result.Items[j].ID
	})
	return result, nil
}

func (sm *siteManager) read(provider, id string) (site, error) {
	data, err := os.ReadFile(sm.metaPath(provider, id))
	if err != nil {
		return site{}, err
	}
	var item site
	if err := json.Unmarshal(data, &item); err != nil {
		return site{}, err
	}
	if item.ID != id || item.Provider != provider {
		return site{}, errors.New("网站配置已损坏")
	}
	return item, nil
}

func (sm *siteManager) checkDomainConflict(candidate site) error {
	files, err := os.ReadDir(sm.siteDir(candidate.Provider))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	wanted := map[string]bool{}
	for _, domain := range candidate.Domains {
		wanted[domain] = true
	}
	for _, file := range files {
		if !strings.HasSuffix(file.Name(), ".json") || file.Name() == candidate.ID+".json" {
			continue
		}
		existing, err := sm.read(candidate.Provider, strings.TrimSuffix(file.Name(), ".json"))
		if err != nil {
			return err
		}
		for _, domain := range existing.Domains {
			if wanted[domain] {
				return fmt.Errorf("域名 %s 已绑定到同一 Web 服务的其他网站", domain)
			}
		}
	}
	return nil
}

func siteConfig(item site, port int, phpTarget string) []byte {
	domains := strings.Join(item.Domains, " ")
	access := filepath.Join("/www/seraphim/logs", item.Provider+"-"+item.ID+"-access.log")
	problem := filepath.Join("/www/seraphim/logs", item.Provider+"-"+item.ID+"-error.log")
	webRoot := documentRoot(item)
	if item.Provider == "apache" {
		// 正则必须原样写成 "\\.php$"（Go 源码里的 `"\.php$"`）。用 %q 会输出
		// "\\\\.php$"，Apache 把它读成「一个反斜杠 + 任意字符」，永远匹配不到
		// .php 请求：PHP 站点会被当纯文本吐出源码，静态站点的源码保护也会失效。
		const phpFiles = `"\.php$"`
		var body strings.Builder
		fmt.Fprintf(&body, "<VirtualHost *:%d>\n    ServerName %s\n", port, item.Domains[0])
		for _, domain := range item.Domains[1:] {
			fmt.Fprintf(&body, "    ServerAlias %s\n", domain)
		}
		fmt.Fprintf(&body, "    ErrorLog %q\n    CustomLog %q combined\n", problem, access)
		if item.Kind == "static" || item.Kind == "php" {
			fmt.Fprintf(&body, "    DocumentRoot %q\n    <Directory %q>\n        Require all granted\n        Options FollowSymLinks\n        AllowOverride None\n    </Directory>\n", webRoot, webRoot)
			if item.Kind == "php" {
				body.WriteString("    DirectoryIndex index.php index.html\n")
				handler := "proxy:fcgi://" + phpTarget
				if strings.HasPrefix(phpTarget, "unix:") {
					handler = "proxy:" + phpTarget + "|fcgi://localhost/"
				}
				fmt.Fprintf(&body, "    <FilesMatch %s>\n        SetHandler %q\n    </FilesMatch>\n", phpFiles, handler)
			} else {
				fmt.Fprintf(&body, "    <FilesMatch %s>\n        Require all denied\n    </FilesMatch>\n", phpFiles)
			}
		} else {
			fmt.Fprintf(&body, "    ProxyPreserveHost On\n    ProxyPass / %q\n    ProxyPassReverse / %q\n", item.Upstream+"/", item.Upstream+"/")
		}
		body.WriteString("</VirtualHost>\n")
		if item.TLS {
			certificate, key := siteCertificatePaths(item)
			secure := strings.Replace(body.String(), fmt.Sprintf("<VirtualHost *:%d>", port), "<VirtualHost *:443>", 1)
			secure = strings.Replace(secure, "    ErrorLog", fmt.Sprintf("    SSLEngine on\n    SSLCertificateFile %q\n    SSLCertificateKeyFile %q\n    ErrorLog", certificate, key), 1)
			body.WriteString(secure)
		}
		return []byte(body.String())
	}
	var body strings.Builder
	fmt.Fprintf(&body, "server {\n    listen %d;\n    server_name %s;\n", port, domains)
	// 面板托管的站点默认放开请求体大小，并关闭代理响应落临时文件：
	// 默认的 1m 会让后台上传失败，proxy_temp 所在分区不够时大文件下载也会断。
	body.WriteString("    client_max_body_size 64m;\n    proxy_max_temp_file_size 0;\n")
	if item.TLS {
		certificate, key := siteCertificatePaths(item)
		fmt.Fprintf(&body, "    listen 443 ssl;\n    ssl_certificate %s;\n    ssl_certificate_key %s;\n", certificate, key)
	}
	fmt.Fprintf(&body, "    access_log %s;\n    error_log %s warn;\n", access, problem)
	if item.Kind == "static" || item.Kind == "php" {
		fmt.Fprintf(&body, "    root %s;\n", webRoot)
		if item.Kind == "php" {
			fastcgiParams := "/www/seraphim/server/nginx/conf/fastcgi_params"
			if item.Provider == "openresty" {
				fastcgiParams = "/www/seraphim/server/openresty/nginx/conf/fastcgi_params"
			}
			fmt.Fprintf(&body, "    index index.php index.html;\n    location / { try_files $uri $uri/ /index.php?$query_string; }\n    location ~ \\.php$ {\n        try_files $uri =404;\n        include %s;\n        fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name;\n        fastcgi_pass %s;\n    }\n", fastcgiParams, phpTarget)
		} else {
			body.WriteString("    index index.html;\n    location / { try_files $uri $uri/ $uri.html =404; }\n    location ~ \\.php$ { return 404; }\n")
		}
	} else {
		fmt.Fprintf(&body, "    location / {\n        proxy_pass %s;\n        proxy_set_header Host $host;\n        proxy_set_header X-Real-IP $remote_addr;\n        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\n        proxy_set_header X-Forwarded-Proto $scheme;\n    }\n", item.Upstream)
	}
	body.WriteString("}\n")
	return []byte(body.String())
}

func siteCertificatePaths(item site) (string, string) {
	if item.CertificatePath != "" && item.KeyPath != "" {
		return item.CertificatePath, item.KeyPath
	}
	root := filepath.Dir(filepath.Dir(filepath.Dir(item.Root)))
	base := filepath.Join(root, "sites", "certificates", item.Provider, item.ID)
	return filepath.Join(base, "fullchain.pem"), filepath.Join(base, "privkey.pem")
}

func siteTLSBase(base, provider string, enabled bool) string {
	if provider != "apache" {
		return base
	}
	const begin = "# Seraphim managed TLS begin\n"
	const end = "# Seraphim managed TLS end\n"
	if start := strings.Index(base, begin); start >= 0 {
		if stop := strings.Index(base[start:], end); stop >= 0 {
			base = base[:start] + base[start+stop+len(end):]
		}
	}
	// Migrate the unmarked lines written by earlier versions immediately before our include.
	base = strings.Replace(base, "LoadModule ssl_module modules/mod_ssl.so\nListen 443\nIncludeOptional ", "IncludeOptional ", 1)
	if !enabled {
		return base
	}
	var additions strings.Builder
	if !regexp.MustCompile(`(?m)^\s*LoadModule ssl_module\s+`).MatchString(base) {
		additions.WriteString("LoadModule ssl_module modules/mod_ssl.so\n")
	}
	if !regexp.MustCompile(`(?m)^\s*Listen 443\s*$`).MatchString(base) {
		additions.WriteString("Listen 443\n")
	}
	if additions.Len() == 0 {
		return base
	}
	managed := begin + additions.String() + end
	if index := strings.Index(base, "IncludeOptional "); index >= 0 {
		return base[:index] + managed + base[index:]
	}
	base += "\n" + managed
	return base
}

func (sm *siteManager) otherTLS(provider, excludedID string) (bool, error) {
	files, err := os.ReadDir(sm.siteDir(provider))
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	for _, file := range files {
		if !strings.HasSuffix(file.Name(), ".json") || file.Name() == excludedID+".json" {
			continue
		}
		other, err := sm.read(provider, strings.TrimSuffix(file.Name(), ".json"))
		if err != nil {
			return false, err
		}
		if other.TLS && other.Enabled {
			return true, nil
		}
	}
	return false, nil
}

// replaceApacheAccount 把 httpd.conf 里的 User/Group 指令统一成共享账户。
// 指令缺失时补在末尾：两者都是全局指令，位置不影响解析。
func replaceApacheAccount(base string) string {
	for _, directive := range []string{"User", "Group"} {
		pattern := regexp.MustCompile(`(?m)^\s*` + directive + `\s+\S+\s*$`)
		if pattern.MatchString(base) {
			base = pattern.ReplaceAllString(base, directive+" "+sharedAccount)
			continue
		}
		base += directive + " " + sharedAccount + "\n"
	}
	return base
}

func siteInclude(base, provider, root string, php bool) ([]byte, error) {
	pattern := filepath.Join(root, "sites", provider, "*.conf")
	if provider == "apache" {
		// Apache 的工作进程也必须以共享账户运行，才读得到站点目录（归 sera 所有）。
		// 安装脚本原先把 daemon 换成 seraphim-apache，这里统一收敛到 sera。
		base = replaceApacheAccount(base)
		for _, module := range []string{"proxy_module", "proxy_http_module", "proxy_fcgi_module"} {
			if module == "proxy_fcgi_module" && !php {
				continue
			}
			// 只认真正生效的 LoadModule。官方 httpd.conf 给每个模块都留了一行被注释的
			// 示例，#LoadModule proxy_fcgi_module 会被 Contains 误判成「已加载」，
			// 于是 fcgi 处理器永远没被加载：Apache 把 .php 当普通文件吐源码，
			// 静态站点的源码保护也一起失效，而 httpd -t 不会报错。
			if regexp.MustCompile(`(?m)^\s*LoadModule\s+` + module + `\s`).MatchString(base) {
				continue
			}
			base += "\nLoadModule " + module + " modules/mod_" + strings.TrimSuffix(module, "_module") + ".so\n"
		}
		if !strings.Contains(base, pattern) {
			base += "IncludeOptional " + pattern + "\n"
		}
		return []byte(base), nil
	}
	// Web 服务工作进程统一以共享账户运行：它既是站点目录的属主，也在 sera 组里，
	// 所以读得到站点内容、连得上 PHP-FPM 的 Unix socket。无论是静态站点还是 PHP
	// 站点都要写这一行——worker 用系统默认账户（nobody）时连站点目录都进不去。
	userDirective := regexp.MustCompile(`(?m)^\s*user\s+[^;]+;\s*$`)
	if userDirective.MatchString(base) {
		base = userDirective.ReplaceAllString(base, "user "+sharedAccount+";")
	} else {
		base = "user " + sharedAccount + ";\n" + base
	}
	if strings.Contains(base, pattern) {
		return []byte(base), nil
	}
	trimmed := strings.TrimRight(base, " \t\r\n")
	if !strings.HasSuffix(trimmed, "}") || !strings.Contains(trimmed, "http {") {
		return nil, errors.New("未找到 Web 服务的 http 配置块，请先检查主配置")
	}
	pos := strings.LastIndex(trimmed, "}")
	return []byte(trimmed[:pos] + "    include " + pattern + ";\n" + trimmed[pos:] + "\n"), nil
}

// ensureDefaultVhost 给 nginx/openresty 主配置补一个显式 default_server 兜底块：
// 未匹配任何站点域名的请求（包括已停用站点的域名）一律拒绝。
// 老安装脚本生成的兜底块没标 default_server，include 又排在它前面，
// nginx 便把停用站点的域名请求塞给字典序第一个 vhost——停用了却照样能访问。
// 幂等：配置里已有 default_server 就不动；补丁后 -t 校验失败就回滚，不碰运行中的服务。
func (sm *siteManager) ensureDefaultVhost() {
	configs := map[string]string{
		"nginx":     filepath.Join(sm.root, "server/nginx/conf/nginx.conf"),
		"openresty": filepath.Join(sm.root, "server/openresty/nginx/conf/nginx.conf"),
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	for provider, path := range configs {
		data, err := os.ReadFile(path)
		if err != nil {
			continue // 这个 Web 服务没装
		}
		if strings.Contains(string(data), "default_server") {
			continue
		}
		trimmed := strings.TrimRight(string(data), " \t\r\n")
		if !strings.HasSuffix(trimmed, "}") || !strings.Contains(trimmed, "http {") {
			continue
		}
		info, err := os.Stat(path)
		if err != nil {
			continue
		}
		// ssl_reject_handshake 需要 nginx ≥ 1.19.4；面板自带的 1.30 没问题。
		blocks := `
    # 未绑定域名一律拒绝：停用的站点不再被其他 vhost 接盘。
    server {
        listen 80 default_server;
        server_name _;
        return 404;
    }
    server {
        listen 443 ssl default_server;
        ssl_reject_handshake on;
        server_name _;
    }
`
		pos := strings.LastIndex(trimmed, "}")
		next := trimmed[:pos] + blocks + trimmed[pos:] + "\n"
		if err := atomicSiteWrite(path, []byte(next), info.Mode().Perm()); err != nil {
			fmt.Fprintln(os.Stderr, "default vhost patch failed:", err)
			continue
		}
		if err := sm.test(ctx, provider); err != nil {
			// 新配置过不了校验（比如 nginx 版本不支持 ssl_reject_handshake），回滚了事。
			_ = atomicSiteWrite(path, data, info.Mode().Perm())
			fmt.Fprintln(os.Stderr, "default vhost patch rejected, rolled back:", err)
			continue
		}
		if sm.isRunning(ctx, provider) {
			_ = sm.reload(ctx, provider)
		}
	}
}

func atomicSiteWrite(path string, data []byte, mode os.FileMode) error {
	if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
		return err
	}
	temp, err := os.CreateTemp(filepath.Dir(path), ".sera-site-*")
	if err != nil {
		return err
	}
	defer os.Remove(temp.Name())
	if _, err := temp.Write(data); err != nil {
		temp.Close()
		return err
	}
	if err := temp.Chmod(mode); err != nil {
		temp.Close()
		return err
	}
	if err := temp.Close(); err != nil {
		return err
	}
	return os.Rename(temp.Name(), path)
}

func ensureSiteRoot(root, provider, id string) error {
	siteRoot := filepath.Join(root, "web", provider, id)
	webRoot := filepath.Join(root, "web")
	for _, directory := range []string{
		webRoot,
		filepath.Join(root, "web", provider),
		siteRoot,
	} {
		info, err := os.Lstat(directory)
		if errors.Is(err, os.ErrNotExist) {
			if err := os.Mkdir(directory, 0755); err != nil {
				return err
			}
			info, err = os.Lstat(directory)
		}
		if err != nil {
			return err
		}
		if info.Mode()&os.ModeSymlink != 0 {
			// 数据盘布局会把 /www/seraphim/web 链接到数据目录，这一层必须放行。
			// provider 目录和站点根仍是真实目录：否则 API key 持有者能把 nginx
			// 指向服务器任意位置，也会让删除站点时越过预期范围。
			if directory != webRoot {
				return fmt.Errorf("网站目录不能是软链接或文件：%s", directory)
			}
			resolved, statErr := os.Stat(directory)
			if statErr != nil {
				return statErr
			}
			if !resolved.IsDir() {
				return fmt.Errorf("网站目录不能是软链接或文件：%s", directory)
			}
			info = resolved
		}
		if !info.IsDir() {
			return fmt.Errorf("网站目录不能是软链接或文件：%s", directory)
		}
		// 上层目录只需可遍历，站点目录自身的归属与权限交给 prepareSiteRoot。
		if directory != siteRoot {
			if err := os.Chmod(directory, info.Mode().Perm()|0755); err != nil {
				return err
			}
		}
	}
	return nil
}

type siteSnapshot struct {
	path   string
	data   []byte
	exists bool
	mode   os.FileMode
}

func snapshotSite(path string) (siteSnapshot, error) {
	stat, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return siteSnapshot{path: path}, nil
	}
	if err != nil {
		return siteSnapshot{}, err
	}
	if !stat.Mode().IsRegular() {
		return siteSnapshot{}, fmt.Errorf("配置不是普通文件：%s", path)
	}
	data, err := os.ReadFile(path)
	return siteSnapshot{path: path, data: data, exists: true, mode: stat.Mode().Perm()}, err
}
func restoreSites(snapshots []siteSnapshot) {
	for _, previous := range snapshots {
		if previous.exists {
			_ = atomicSiteWrite(previous.path, previous.data, previous.mode)
		} else {
			_ = os.Remove(previous.path)
		}
	}
}

// sameSiteSettings 判断两份元数据除标签外是否完全一致。一致的话就只是改了个名字，
// 站点配置和 Web 服务都不需要动。
func sameSiteSettings(a, b site) bool {
	return a.ID == b.ID && a.Provider == b.Provider && a.Kind == b.Kind &&
		a.Upstream == b.Upstream && a.PHPVersion == b.PHPVersion && a.Root == b.Root &&
		a.DocumentRoot == b.DocumentRoot &&
		a.Enabled == b.Enabled && a.CustomConf == b.CustomConf && a.TLS == b.TLS &&
		a.CertificatePath == b.CertificatePath && a.KeyPath == b.KeyPath &&
		slices.Equal(a.Domains, b.Domains)
}

func (sm *siteManager) apply(input site, deleteSite, creating bool) (site, error) {
	if !sm.software.beginServiceAction() {
		return site{}, errors.New("另一个软件操作正在进行")
	}
	defer sm.software.endServiceAction()
	sm.mu.Lock()
	defer sm.mu.Unlock()
	if !validSiteProvider(input.Provider) || !validSiteDomain(input.ID) {
		return site{}, errors.New("网站标识无效")
	}
	installed := sm.installed(input.Provider)
	if !installed && !deleteSite {
		return site{}, errors.New("请先在软件商店安装对应 Web 服务")
	}
	if !installed && deleteSite {
		if _, err := snapshotSite(sm.metaPath(input.Provider, input.ID)); err != nil {
			return site{}, err
		}
		if err := os.Remove(sm.metaPath(input.Provider, input.ID)); err != nil {
			return site{}, err
		}
		if err := os.Remove(sm.confPath(input.Provider, input.ID)); err != nil && !errors.Is(err, os.ErrNotExist) {
			return site{}, err
		}
		// 外部证书归发布方所有，删站点不能连人家的证书目录一起删掉。
		if input.CertificatePath == "" {
			certificate, _ := siteCertificatePaths(input)
			if err := os.RemoveAll(filepath.Dir(certificate)); err != nil {
				return site{}, err
			}
		}
		return input, nil
	}
	if !deleteSite {
		var err error
		input, err = sm.normalize(input)
		if err != nil {
			return site{}, err
		}
		if input.Root != filepath.Join(sm.root, "web", input.Provider, input.ID) {
			return site{}, errors.New("网站目录必须位于 /www/seraphim/web 下")
		}
		if !creating {
			// 只改了标签：站点设置一个字都没变，不重写 vhost，也不让 Web 服务 reload 一次。
			if existing, err := sm.read(input.Provider, input.ID); err == nil &&
				existing.Label != input.Label && sameSiteSettings(existing, input) {
				if err := sm.writeMeta(input); err != nil {
					return site{}, err
				}
				return sm.describeCertificate(input), nil
			}
		}
		if err := sm.checkDomainConflict(input); err != nil {
			return site{}, err
		}
	}
	basePath := sm.basePath(input.Provider)
	paths := []string{basePath, sm.metaPath(input.Provider, input.ID), sm.confPath(input.Provider, input.ID)}
	snapshots := make([]siteSnapshot, 0, len(paths))
	for _, path := range paths {
		old, err := snapshotSite(path)
		if err != nil {
			return site{}, err
		}
		snapshots = append(snapshots, old)
	}
	if creating && snapshots[1].exists {
		return site{}, errors.New("网站已存在")
	}
	if !creating && !snapshots[1].exists {
		return site{}, os.ErrNotExist
	}
	if !snapshots[0].exists {
		return site{}, errors.New("Web 服务主配置不存在")
	}
	otherTLS, err := sm.otherTLS(input.Provider, input.ID)
	if err != nil {
		return site{}, err
	}
	// 证书文件被手工删掉、或从只恢复了一部分的备份里捡回来时，元数据里仍留着 tls=true，
	// 于是 vhost 引用一个不存在的证书：Web 服务的配置检查会失败，之后保存任何网站都 409。
	// 这里就地纠正——没有证书文件就当没启用 HTTPS，vhost 回到只用 80 的状态。
	input.TLS = input.TLS && siteCertificateExists(input)
	needsTLS := otherTLS || (!deleteSite && input.TLS && input.Enabled)
	if err := os.MkdirAll(sm.siteDir(input.Provider), 0755); err != nil {
		return site{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	changed := false
	defer func() {
		if changed {
			restoreSites(snapshots)
		}
	}()
	if deleteSite {
		if !snapshots[1].exists {
			return site{}, os.ErrNotExist
		}
		if err := os.Remove(paths[1]); err != nil {
			return site{}, err
		}
		changed = true
		if err := os.Remove(paths[2]); err != nil && !errors.Is(err, os.ErrNotExist) {
			return site{}, err
		}
		if input.Provider == "apache" {
			if err := atomicSiteWrite(basePath, []byte(siteTLSBase(string(snapshots[0].data), input.Provider, needsTLS)), snapshots[0].mode); err != nil {
				return site{}, err
			}
		}
	} else {
		if input.Kind == "static" || input.Kind == "php" {
			// 外部 DocumentRoot 由发布方维护，面板不创建也不改属；
			// 只有标准站点目录才需要准备归属和权限。
			if input.DocumentRoot == "" || input.DocumentRoot == input.Root {
				if err := ensureSiteRoot(sm.root, input.Provider, input.ID); err != nil {
					return site{}, err
				}
				// 站点目录归共享业务账户：PHP 才能在站点里写文件、建上传目录。
				// 静态站点同样归它，与项目保持一致，权限模型只有 root 与 sera 两层。
				if err := sm.prepareSiteRoot(input); err != nil {
					return site{}, err
				}
			}
		}
		base, err := siteInclude(string(snapshots[0].data), input.Provider, sm.root, input.Kind == "php")
		if err != nil {
			return site{}, err
		}
		base = []byte(siteTLSBase(string(base), input.Provider, needsTLS))
		changed = true
		if err := atomicSiteWrite(basePath, base, snapshots[0].mode); err != nil {
			return site{}, err
		}
		if input.Enabled {
			port := 80
			for _, provider := range siteProviders {
				if provider.ID == input.Provider {
					port = provider.Port
				}
			}
			phpTarget := ""
			if input.Kind == "php" {
				// 对应版本的 FPM 先就绪，vhost 才知道该转发到哪里。
				if err := sm.ensurePHP(ctx, input.PHPVersion); err != nil {
					return site{}, err
				}
				phpTarget, err = sm.phpTarget(input.PHPVersion)
				if err != nil {
					return site{}, err
				}
			}
			// 人工改过的配置不动它：用户可能是加了 location、rewrite、client_max_body_size
			// 这类模板里没有的东西，任何一次「编辑网站」都把它冲掉的话，这个编辑器就白给了。
			if !input.CustomConf || !snapshots[2].exists {
				if err := atomicSiteWrite(paths[2], siteConfig(input, port, phpTarget), 0644); err != nil {
					return site{}, err
				}
				// 文件刚按模板重写（新建、停用后再启用、或本来就没人改过），
				// 「人工维护」的标记就不成立了，别把它留在元数据里误导下一次保存。
				input.CustomConf = false
			}
		} else if err := os.Remove(paths[2]); err != nil && !errors.Is(err, os.ErrNotExist) {
			return site{}, err
		}
		// 元数据最后写：上面的分支可能把 CustomConf 收敛回 false。
		if err := sm.writeMeta(input); err != nil {
			return site{}, err
		}
	}
	if err := sm.test(ctx, input.Provider); err != nil {
		return site{}, err
	}
	if sm.isRunning(ctx, input.Provider) {
		if err := sm.reload(ctx, input.Provider); err != nil {
			return site{}, err
		}
	} else if !deleteSite && input.Enabled {
		if err := sm.start(ctx, input.Provider); err != nil {
			return site{}, err
		}
	}
	changed = false
	if deleteSite {
		// 外部证书归发布方所有，删站点不能连人家的证书目录一起删掉。
		if input.CertificatePath == "" {
			certificate, _ := siteCertificatePaths(input)
			if err := os.RemoveAll(filepath.Dir(certificate)); err != nil {
				return site{}, err
			}
		}
	}
	return input, nil
}

func sameDomains(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	x := append([]string(nil), a...)
	y := append([]string(nil), b...)
	sort.Strings(x)
	sort.Strings(y)
	for i := range x {
		if x[i] != y[i] {
			return false
		}
	}
	return true
}

// publishSiteHandler 是给发布流程用的幂等入口：同一组域名重复调用只更新，
// 不报「网站已存在」。泛域名允许最左侧的 "*."；外部证书只引用路径、不复制。
type publishStaticResult struct {
	Site                 site     `json:"site"`
	ResolvedDocumentRoot string   `json:"resolved_document_root,omitempty"`
	CertificateIssued    bool     `json:"certificate_issued"`
	CertificateExpiresAt string   `json:"certificate_expires_at,omitempty"`
	CertificateError     string   `json:"certificate_error,omitempty"`
	Warnings             []string `json:"warnings,omitempty"`
}

// publishStaticHandler 发布一个静态站：document_root 直接指向服务器上已有的
// 网站文件，先创建 HTTP 站点，再用 acme.sh 的 webroot 模式完成 HTTP-01 验证，
// 最后部署证书并启用 443。
func (a *api) publishStaticHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if !a.authorized(r) {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", "POST")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var input struct {
		Provider         string   `json:"provider"`
		Domain           string   `json:"domain"`
		Domains          []string `json:"domains"`
		DocumentRoot     string   `json:"document_root"`
		Label            string   `json:"label"`
		Email            string   `json:"email"`
		IssueCertificate *bool    `json:"issue_certificate"`
		Force            bool     `json:"force"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&input); err != nil {
		http.Error(w, "invalid website JSON", http.StatusBadRequest)
		return
	}
	domains := input.Domains
	if len(domains) == 0 && strings.TrimSpace(input.Domain) != "" {
		domains = []string{input.Domain}
	}
	for _, domain := range domains {
		if strings.HasPrefix(strings.TrimSpace(domain), "*.") {
			http.Error(w, "HTTP-01 不支持泛域名，请传具体域名", http.StatusBadRequest)
			return
		}
	}
	if strings.TrimSpace(input.DocumentRoot) == "" {
		http.Error(w, "请传 document_root（网站文件所在目录）", http.StatusBadRequest)
		return
	}
	if strings.TrimSpace(input.Provider) == "" {
		input.Provider = "nginx"
	}
	// HTTP-01 固定访问 80 端口；apache/openresty 在面板里监听 8082/8083，
	// 无法完成验证。需要签发证书时只允许 nginx。
	if input.Provider != "nginx" {
		http.Error(w, "HTTP-01 发布目前只支持 nginx（80 端口）", http.StatusBadRequest)
		return
	}
	item := site{
		Provider:     input.Provider,
		Domains:      domains,
		Kind:         "static",
		DocumentRoot: input.DocumentRoot,
		Label:        input.Label,
		Enabled:      true,
	}
	item, err := a.sites.normalize(item)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	item.ID = siteID(item.Domains)
	item.Root = filepath.Join(a.sites.root, "web", item.Provider, item.ID)
	if item.DocumentRoot == item.Root {
		item.DocumentRoot = ""
	}
	webRoot := documentRoot(item)
	if info, err := os.Stat(filepath.Join(webRoot, "index.html")); err != nil || !info.Mode().IsRegular() {
		http.Error(w, "document_root 下缺少 index.html，发布后首页会是空的", http.StatusBadRequest)
		return
	}

	existing, readErr := a.sites.read(item.Provider, item.ID)
	creating := errors.Is(readErr, os.ErrNotExist)
	if readErr != nil && !creating {
		http.Error(w, readErr.Error(), http.StatusConflict)
		return
	}
	if !creating {
		if !sameDomains(existing.Domains, item.Domains) {
			http.Error(w, "站点标识已被其他域名占用", http.StatusConflict)
			return
		}
		if input.Label == "" {
			item.Label = existing.Label
		}
		// 重复发布时不要临时把 HTTPS 关掉；证书部署阶段会再刷新配置。
		item.TLS = existing.TLS
	}
	applied, err := a.sites.apply(item, false, creating)
	if err != nil {
		http.Error(w, err.Error(), http.StatusConflict)
		return
	}
	result := publishStaticResult{Site: applied}
	if resolved, err := filepath.EvalSymlinks(documentRoot(applied)); err == nil {
		result.ResolvedDocumentRoot = resolved
	}
	for _, name := range []string{"robots.txt", "sitemap.xml", "llms.txt"} {
		if _, err := os.Stat(filepath.Join(webRoot, name)); err != nil {
			result.Warnings = append(result.Warnings, name+" 不存在")
		}
	}
	issue := input.IssueCertificate == nil || *input.IssueCertificate
	if issue {
		if a.sites.issuer == nil {
			http.Error(w, "证书签发器未配置", http.StatusBadGateway)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 180*time.Second)
		defer cancel()
		certificate, privateKey, issueErr := a.sites.issuer.Issue(
			ctx, applied.Domains, documentRoot(applied), input.Email, input.Force)
		if issueErr != nil {
			// 已有可用证书时，ACME 临时失败不应该让整个发布失败。
			if cert, key, readCertErr := readSiteCertificate(applied); readCertErr == nil {
				if deployErr := a.sites.deployCertificate(applied.Provider, applied.ID, cert, key); deployErr != nil {
					result.CertificateError = issueErr.Error() + "；重新部署现有证书失败：" + deployErr.Error()
				} else {
					result.CertificateError = issueErr.Error()
				}
			} else {
				http.Error(w, "站点已创建，但证书申请失败："+issueErr.Error(), http.StatusBadGateway)
				return
			}
		} else {
			if err := a.sites.deployCertificate(applied.Provider, applied.ID, certificate, privateKey); err != nil {
				http.Error(w, "站点已创建，但证书部署失败："+err.Error(), http.StatusBadGateway)
				return
			}
			result.CertificateIssued = true
		}
	}
	if updated, err := a.sites.read(applied.Provider, applied.ID); err == nil {
		result.Site = a.sites.describeRoot(a.sites.describeCertificate(updated))
	}
	result.CertificateExpiresAt = result.Site.TLSExpiresAt
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	if creating {
		w.WriteHeader(http.StatusCreated)
	} else {
		w.WriteHeader(http.StatusOK)
	}
	_ = json.NewEncoder(w).Encode(result)
}

func (a *api) publishSiteHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if !a.authorized(r) {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", "POST")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	// enabled 用指针：没传时新建默认启用、更新沿用原状态，避免发布端
	// 漏一个字段就把线上站点停用（停用会删掉 vhost）。
	var payload struct {
		site
		Enabled *bool `json:"enabled"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&payload); err != nil {
		http.Error(w, "invalid website JSON", http.StatusBadRequest)
		return
	}
	input := payload.site
	input.ID = ""
	input.CustomConf = false
	if payload.Enabled != nil {
		input.Enabled = *payload.Enabled
	}
	input, err := a.sites.normalize(input)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	input.ID = siteID(input.Domains)
	input.Root = filepath.Join(a.sites.root, "web", input.Provider, input.ID)

	existing, readErr := a.sites.read(input.Provider, input.ID)
	creating := errors.Is(readErr, os.ErrNotExist)
	if readErr != nil && !creating {
		http.Error(w, readErr.Error(), http.StatusConflict)
		return
	}
	if creating && payload.Enabled == nil {
		input.Enabled = true
	}
	if !creating {
		if !sameDomains(existing.Domains, input.Domains) {
			http.Error(w, "站点标识已被其他域名占用", http.StatusConflict)
			return
		}
		if payload.Enabled == nil {
			input.Enabled = existing.Enabled
		}
		if input.Label == "" {
			input.Label = existing.Label
		}
		// 发布请求没带证书时沿用原设置，避免一次发布把 HTTPS 冲掉。
		if input.CertificatePath == "" {
			if existing.CertificatePath != "" {
				input.CertificatePath, input.KeyPath = existing.CertificatePath, existing.KeyPath
			}
			input.TLS = existing.TLS
		}
	}
	item, err := a.sites.apply(input, false, creating)
	if err != nil {
		http.Error(w, err.Error(), http.StatusConflict)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	if creating {
		w.WriteHeader(http.StatusCreated)
	} else {
		w.WriteHeader(http.StatusOK)
	}
	_ = json.NewEncoder(w).Encode(item)
}

func (a *api) sitesHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if !a.authorized(r) {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	if r.URL.Path == "/v1/sites/publish" {
		a.publishSiteHandler(w, r)
		return
	}
	if r.URL.Path == "/v1/sites/publish-static" {
		a.publishStaticHandler(w, r)
		return
	}
	if r.URL.Path == "/v1/sites" {
		switch r.Method {
		case http.MethodGet:
			listing, err := a.sites.list()
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			_ = json.NewEncoder(w).Encode(listing)
		case http.MethodPost:
			var input site
			if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&input); err != nil {
				http.Error(w, "invalid website JSON", http.StatusBadRequest)
				return
			}
			input.ID = ""
			input.CustomConf = false
			input, err := a.sites.normalize(input)
			if err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}
			input.ID = siteID(input.Domains)
			input.Root = filepath.Join(a.sites.root, "web", input.Provider, input.ID)
			if _, err := os.Stat(a.sites.metaPath(input.Provider, input.ID)); err == nil {
				http.Error(w, "website already exists", http.StatusConflict)
				return
			} else if !errors.Is(err, os.ErrNotExist) {
				http.Error(w, err.Error(), http.StatusConflict)
				return
			}
			item, err := a.sites.apply(input, false, true)
			if err != nil {
				http.Error(w, err.Error(), http.StatusConflict)
				return
			}
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(item)
		default:
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		}
		return
	}
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/v1/sites/"), "/")
	if (len(parts) == 3 || len(parts) == 4) && parts[2] == "config" &&
		validSiteProvider(parts[0]) && validSiteDomain(parts[1]) {
		a.siteConfigHandler(w, r, parts)
		return
	}
	if len(parts) == 3 && parts[2] == "certificate" && validSiteProvider(parts[0]) && validSiteDomain(parts[1]) &&
		(r.Method == http.MethodPost || r.Method == http.MethodGet) {
		// GET：返回当前已部署证书的详情与 PEM 原文（不含私钥），供面板「证书」弹窗展示。
		if r.Method == http.MethodGet {
			item, err := a.sites.read(parts[0], parts[1])
			if err != nil {
				http.Error(w, err.Error(), http.StatusNotFound)
				return
			}
			described := a.sites.describeCertificate(item)
			certPath, _ := siteCertificatePaths(item)
			resp := map[string]any{
				"tls":        described.TLS,
				"domains":    described.TLSDomains,
				"issuer":     described.TLSIssuer,
				"expires_at": described.TLSExpiresAt,
				"auto_renew": described.TLSType == "acme",
				"source":     "panel",
			}
			if item.CertificatePath != "" {
				resp["source"] = "external"
				resp["certificate_path"] = item.CertificatePath
			}
			if pemData, err := os.ReadFile(certPath); err == nil {
				resp["certificate"] = string(pemData)
			}
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			_ = json.NewEncoder(w).Encode(resp)
			return
		}
		// mode = "upload"（默认）：直接上传证书与私钥内容部署；
		// mode = "acme"：对已有站点用 acme.sh webroot HTTP-01 在线签发后部署。
		var input struct {
			Mode        string `json:"mode"`
			Certificate string `json:"certificate"`
			PrivateKey  string `json:"private_key"`
			Email       string `json:"email"`
			Force       bool   `json:"force"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256<<10)).Decode(&input); err != nil {
			http.Error(w, "证书参数无效", http.StatusBadRequest)
			return
		}
		if input.Mode == "" {
			input.Mode = "upload"
		}
		if input.Mode != "upload" && input.Mode != "acme" {
			http.Error(w, "mode 只支持 upload 或 acme", http.StatusBadRequest)
			return
		}
		if input.Mode == "upload" {
			if err := a.sites.deployCertificate(parts[0], parts[1], input.Certificate, input.PrivateKey); err != nil {
				http.Error(w, err.Error(), http.StatusConflict)
				return
			}
			w.WriteHeader(http.StatusNoContent)
			return
		}
		// 在线签发：HTTP-01 验证走 80 端口，只有 nginx 在面板里占着 80。
		if parts[0] != "nginx" {
			http.Error(w, "HTTP-01 签发目前只支持 nginx（80 端口）", http.StatusBadRequest)
			return
		}
		if a.sites.issuer == nil {
			http.Error(w, "证书签发器未配置", http.StatusBadGateway)
			return
		}
		item, err := a.sites.read(parts[0], parts[1])
		if err != nil {
			http.Error(w, err.Error(), http.StatusNotFound)
			return
		}
		if !item.Enabled {
			http.Error(w, "请先启用网站（HTTP-01 验证需要站点在线）", http.StatusConflict)
			return
		}
		for _, domain := range item.Domains {
			if strings.HasPrefix(strings.TrimSpace(domain), "*.") {
				http.Error(w, "HTTP-01 不支持泛域名，请改用上传证书或把泛域名拆成具体域名", http.StatusBadRequest)
				return
			}
		}
		ctx, cancel := context.WithTimeout(r.Context(), 180*time.Second)
		defer cancel()
		certificate, privateKey, issueErr := a.sites.issuer.Issue(
			ctx, item.Domains, documentRoot(item), input.Email, input.Force)
		if issueErr != nil {
			http.Error(w, "证书签发失败："+issueErr.Error(), http.StatusBadGateway)
			return
		}
		if err := a.sites.deployCertificate(parts[0], parts[1], certificate, privateKey); err != nil {
			http.Error(w, "证书已签发，但部署失败："+err.Error(), http.StatusBadGateway)
			return
		}
		// 打上在线签发标记：自动续期只管 tls_type=acme 的站点。
		_ = a.sites.markACME(parts[0], parts[1])
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if len(parts) != 2 || !validSiteProvider(parts[0]) || !validSiteDomain(parts[1]) {
		http.NotFound(w, r)
		return
	}
	provider, id := parts[0], parts[1]
	current, err := a.sites.read(provider, id)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	switch r.Method {
	case http.MethodPut, http.MethodPatch:
		// 部分更新：没传的字段保持原值。老客户端继续传完整 settings 也照常工作；
		// label 传空串才是清除，provider / id / root 不允许通过这里改。
		var patch struct {
			Domains         *[]string `json:"domains"`
			Kind            *string   `json:"kind"`
			Upstream        *string   `json:"upstream"`
			PHPVersion      *string   `json:"php_version"`
			Enabled         *bool     `json:"enabled"`
			Label           *string   `json:"label"`
			TLS             *bool     `json:"tls"`
			CertificatePath *string   `json:"certificate_path"`
			KeyPath         *string   `json:"key_path"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&patch); err != nil {
			http.Error(w, "invalid website JSON", http.StatusBadRequest)
			return
		}
		if patch.Domains == nil && patch.Kind == nil && patch.Upstream == nil &&
			patch.PHPVersion == nil && patch.Enabled == nil && patch.Label == nil &&
			patch.TLS == nil && patch.CertificatePath == nil && patch.KeyPath == nil {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		item := current
		if patch.Domains != nil {
			item.Domains = *patch.Domains
		}
		if patch.Kind != nil {
			item.Kind = *patch.Kind
		}
		if patch.Upstream != nil {
			item.Upstream = *patch.Upstream
		}
		if patch.PHPVersion != nil {
			item.PHPVersion = *patch.PHPVersion
		}
		if patch.Enabled != nil {
			item.Enabled = *patch.Enabled
		}
		if patch.Label != nil {
			item.Label = *patch.Label
		}
		if patch.TLS != nil {
			item.TLS = *patch.TLS
		}
		if patch.CertificatePath != nil || patch.KeyPath != nil {
			if patch.CertificatePath == nil || patch.KeyPath == nil {
				http.Error(w, "证书路径必须成对提供", http.StatusBadRequest)
				return
			}
			item.CertificatePath, item.KeyPath = *patch.CertificatePath, *patch.KeyPath
		}
		// 人工维护的配置是站点状态，不是表单字段：客户端不传也得继承过来，
		// 否则「编辑网站 → 保存」一次就把用户手写的配置冲回模板。
		item.CustomConf = current.CustomConf
		item, err = a.sites.normalize(item)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		if _, err := a.sites.apply(item, false, false); err != nil {
			http.Error(w, err.Error(), http.StatusConflict)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	case http.MethodDelete:
		_, err := a.sites.apply(current, true, false)
		if err != nil {
			http.Error(w, err.Error(), http.StatusConflict)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}
