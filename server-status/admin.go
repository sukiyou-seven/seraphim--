package main

import (
	"embed"
	"io/fs"
	"net/http"
)

// adminStaticFS 内嵌管理页面。「放弃 Swift 客户端」之后这就是面板的主要入口：
// 服务端单文件自带界面，浏览器打开 https://host:27520/admin 即可。
// 认证沿用 API 的 Bearer 令牌（config/token 或 config/api-key），
// 页面本身不设权限——没有令牌也只会看到一个登录框。
//
//go:embed adminstatic
var adminStaticFS embed.FS

func adminStatic() (fs.FS, error) {
	return fs.Sub(adminStaticFS, "adminstatic")
}

// adminHandler 提供管理页面静态资源。API 仍走 /v1/* 原有认证，这里只发页面。
func (a *api) adminHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	sub, err := adminStatic()
	if err != nil {
		http.Error(w, "admin page unavailable", http.StatusInternalServerError)
		return
	}
	// /admin 301 到 /admin/：页面里的资源用 /admin/ 前缀的绝对路径引用，
	// 但相对路径在无尾斜杠的 URL 上会解析到站点根，这里统一规范化。
	if r.URL.Path == "/admin" {
		http.Redirect(w, r, "/admin/", http.StatusMovedPermanently)
		return
	}
	if r.URL.Path == "/admin/" {
		data, err := fs.ReadFile(sub, "index.html")
		if err != nil {
			http.Error(w, "admin page unavailable", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write(data)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	http.StripPrefix("/admin/", http.FileServer(http.FS(sub))).ServeHTTP(w, r)
}
