package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestAdminHandlerServesEmbeddedPage(t *testing.T) {
	a := &api{}
	for _, path := range []string{"/admin/", "/admin/app.js", "/admin/style.css"} {
		recorder := httptest.NewRecorder()
		a.adminHandler(recorder, httptest.NewRequest("GET", path, nil))
		if recorder.Code != 200 {
			t.Fatalf("%s: status %d", path, recorder.Code)
		}
		if strings.TrimSpace(recorder.Body.String()) == "" {
			t.Fatalf("%s: empty body", path)
		}
	}
	// /admin 301 到 /admin/：不带尾斜杠时相对路径的资源会落到站点根。
	recorder := httptest.NewRecorder()
	a.adminHandler(recorder, httptest.NewRequest("GET", "/admin", nil))
	if recorder.Code != http.StatusMovedPermanently ||
		recorder.Header().Get("Location") != "/admin/" {
		t.Fatalf("/admin 应该 301 到 /admin/: %d", recorder.Code)
	}
	recorder = httptest.NewRecorder()
	a.adminHandler(recorder, httptest.NewRequest("GET", "/admin/", nil))
	if recorder.Code != 200 || !strings.Contains(recorder.Body.String(), "/admin/style.css") {
		t.Fatalf("admin index should reference absolute asset paths: %d", recorder.Code)
	}
	// 静态页不设权限，但 API 必须仍然要求令牌——两条腿不能混。
	recorder = httptest.NewRecorder()
	a.status(recorder, httptest.NewRequest("GET", "/v1/status", nil))
	if recorder.Code != 401 {
		t.Fatalf("API without token: status %d", recorder.Code)
	}
	// 写操作不允许，避免跨站请求钻进来。
	recorder = httptest.NewRecorder()
	a.adminHandler(recorder, httptest.NewRequest("POST", "/admin", nil))
	if recorder.Code != 405 {
		t.Fatalf("POST /admin: status %d", recorder.Code)
	}
}
