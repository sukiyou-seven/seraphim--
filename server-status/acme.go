package main

import (
	"bytes"
	"context"
	_ "embed"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

// 面板自带 acme.sh（acmesh-official 3.1.1）：启动时落到面板目录，
// findACMEScript 能搜到它，不再依赖服务器上手工安装。
//
//go:embed acmesh/acme.sh
var embeddedACMEScript []byte

// ensureACMEScript 把内置的 acme.sh 写到 /www/seraphim/server/acme/acme.sh。
// 幂等：内容一致就跳过；面板服务单元 UMask=0077，写完显式 Chmod 回 0755。
func ensureACMEScript(root string) {
	path := filepath.Join(root, "server/acme/acme.sh")
	if data, err := os.ReadFile(path); err == nil && bytes.Equal(data, embeddedACMEScript) {
		return
	}
	if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
		fmt.Fprintln(os.Stderr, "materialize acme.sh:", err)
		return
	}
	if err := os.WriteFile(path, embeddedACMEScript, 0755); err != nil {
		fmt.Fprintln(os.Stderr, "materialize acme.sh:", err)
		return
	}
	_ = os.Chmod(path, 0755)
}

// certificateIssuer 抽象证书签发，测试里可以替换成 fake。
type certificateIssuer interface {
	Issue(ctx context.Context, domains []string, webroot, email string, force bool) (certificate, privateKey string, err error)
}

// acmeIssuer 调用服务器上的 acme.sh，用 webroot + HTTP-01 验证静态站域名。
// 不经过 shell，域名和路径都作为独立参数传入。
type acmeIssuer struct {
	script string
	home   string
	email  string
	run    func(context.Context, string, ...string) ([]byte, error)
}

func newACMEIssuer(script, home, email string) *acmeIssuer {
	return &acmeIssuer{
		script: strings.TrimSpace(script),
		home:   strings.TrimSpace(home),
		email:  strings.TrimSpace(email),
	}
}

func findACMEScript(configured string) (string, error) {
	if configured != "" {
		if !filepath.IsAbs(configured) {
			return "", errors.New("acme.sh 路径必须是绝对路径")
		}
		info, err := os.Stat(configured)
		if err != nil || !info.Mode().IsRegular() {
			return "", fmt.Errorf("找不到 acme.sh：%s", configured)
		}
		return configured, nil
	}
	for _, path := range []string{
		"/root/.acme.sh/acme.sh",
		"/usr/local/bin/acme.sh",
		"/usr/bin/acme.sh",
		"/www/seraphim/server/acme/acme.sh",
	} {
		if info, err := os.Stat(path); err == nil && info.Mode().IsRegular() {
			return path, nil
		}
	}
	return "", errors.New("服务器上没有找到 acme.sh；请安装到 /root/.acme.sh/acme.sh，或用 -acme-script 指定")
}

func (a *acmeIssuer) acmeHome() string {
	if a.home != "" {
		return a.home
	}
	if info, err := os.Stat("/root/.acme.sh"); err == nil && info.IsDir() {
		return "/root/.acme.sh"
	}
	return "/www/seraphim/server/acme"
}

func (a *acmeIssuer) runCommand(ctx context.Context, name string, args ...string) ([]byte, error) {
	if a.run != nil {
		return a.run(ctx, name, args...)
	}
	// 面板服务单元带 UMask=0077；acme.sh 直接把验证文件写到 webroot 时
	// 会生成 0600 文件，nginx 的 sera worker 读不到。用固定 shell 包一层
	// umask 022，参数仍按位置传给脚本，不拼命令字符串。
	command := append([]string{"-c", `umask 022; exec "$0" "$@"`, name}, args...)
	cmd := exec.CommandContext(ctx, "/bin/sh", command...)
	return cmd.CombinedOutput()
}

func tailText(data []byte) string {
	text := strings.TrimSpace(string(data))
	if len(text) > 1200 {
		text = text[len(text)-1200:]
	}
	return text
}

// Issue 用 webroot 模式申请证书：acme.sh 把验证文件写进网站根目录的
// .well-known/acme-challenge，由 nginx 直接返回。签发后 install-cert 输出到
// 临时目录，再交给 deployCertificate 统一部署和 reload。
func (a *acmeIssuer) Issue(ctx context.Context, domains []string, webroot, email string, force bool) (string, string, error) {
	if len(domains) == 0 {
		return "", "", errors.New("缺少证书域名")
	}
	if strings.TrimSpace(webroot) == "" {
		return "", "", errors.New("缺少网站根目录")
	}
	script, err := findACMEScript(a.script)
	if err != nil {
		return "", "", err
	}
	home := a.acmeHome()
	if err := os.MkdirAll(home, 0700); err != nil {
		return "", "", err
	}

	args := []string{
		"--issue", "--server", "letsencrypt", "--keylength", "ec-256",
		"--webroot", webroot, "--home", home,
	}
	for _, domain := range domains {
		args = append(args, "-d", domain)
	}
	mail := strings.TrimSpace(email)
	if mail == "" {
		mail = a.email
	}
	if mail != "" {
		args = append(args, "--accountemail", mail)
	}
	if force {
		args = append(args, "--force")
	}
	output, err := a.runCommand(ctx, script, args...)
	if err != nil {
		return "", "", fmt.Errorf("证书申请失败：%s", tailText(output))
	}

	temp, err := os.MkdirTemp("", "sera-acme-*")
	if err != nil {
		return "", "", err
	}
	defer os.RemoveAll(temp)
	certPath := filepath.Join(temp, "fullchain.pem")
	keyPath := filepath.Join(temp, "privkey.pem")
	installArgs := []string{
		"--install-cert", "-d", domains[0],
		"--key-file", keyPath, "--fullchain-file", certPath,
		"--home", home, "--ecc",
	}
	output, err = a.runCommand(ctx, script, installArgs...)
	if err != nil {
		// 老版本 acme.sh 可能不认 --ecc；退回它默认的 ECC 证书目录。
		eccDir := filepath.Join(home, domains[0]+"_ecc")
		certificate, certErr := os.ReadFile(filepath.Join(eccDir, "fullchain.cer"))
		privateKey, keyErr := os.ReadFile(filepath.Join(eccDir, domains[0]+".key"))
		if certErr == nil && keyErr == nil {
			return string(certificate), string(privateKey), nil
		}
		return "", "", fmt.Errorf("证书安装失败：%s", tailText(output))
	}
	certificate, err := os.ReadFile(certPath)
	if err != nil {
		return "", "", fmt.Errorf("读取证书失败：%w", err)
	}
	privateKey, err := os.ReadFile(keyPath)
	if err != nil {
		return "", "", fmt.Errorf("读取私钥失败：%w", err)
	}
	return string(certificate), string(privateKey), nil
}
