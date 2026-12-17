package main

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// 配置写入保留原文件的权限位。
func TestWriteDatabaseConfigFileKeepsMode(t *testing.T) {
	path := filepath.Join(t.TempDir(), "my.cnf")
	if err := os.WriteFile(path, []byte("old"), 0640); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := writeDatabaseConfigFile(path, "[mysqld]\nport=3307\n", info); err != nil {
		t.Fatal(err)
	}
	info, err = os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0640 {
		t.Fatalf("权限应保持 0640，实际 %v", info.Mode().Perm())
	}
	if data, err := os.ReadFile(path); err != nil || !strings.Contains(string(data), "3307") {
		t.Fatalf("新内容没写进去：%v %s", err, data)
	}
}

// configRequest 构造带头认证的配置接口请求。
func configRequest(method, path, body string) *http.Request {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer secret")
	return req
}

// databaseConfigTestAPI 在 databaseTestAPI 之上补一个 services 管理器，
// restartErr 决定 restart 是否失败（nil = 成功）。
func databaseConfigTestAPI(t *testing.T, restartErr error) *api {
	a, _ := databaseTestAPI(t)
	a.services = &serviceManager{run: func(_ context.Context, args ...string) ([]byte, error) {
		if len(args) == 0 {
			return nil, nil
		}
		switch args[0] {
		case "list-unit-files", "list-units":
			return []byte("sera-mysql.service enabled enabled\n"), nil
		case "restart":
			if restartErr != nil {
				return []byte("Job for sera-mysql.service failed"), restartErr
			}
			return []byte(""), nil
		}
		return []byte(""), nil
	}}
	return a
}

// POST 配置成功：写入新内容并重启服务，返回 204。
func TestDatabaseConfigSaveRestartsService(t *testing.T) {
	a := databaseConfigTestAPI(t, nil)
	root := a.databases.root
	path := filepath.Join(root, "server/mysql/my.cnf")
	if err := os.WriteFile(path, []byte("[mysqld]\nport=3306\n"), 0600); err != nil {
		t.Fatal(err)
	}
	a.services.run = func(_ context.Context, args ...string) ([]byte, error) {
		if len(args) > 0 && (args[0] == "list-unit-files" || args[0] == "list-units") {
			return []byte("sera-mysql.service enabled enabled\n"), nil
		}
		return []byte(""), nil
	}
	body := `{"content":"[mysqld]\nport=3307\n"}`
	recorder := httptest.NewRecorder()
	a.databasesHandler(recorder, configRequest("POST", "/v1/databases/mysql/config", body))
	if recorder.Code != http.StatusNoContent {
		t.Fatalf("保存应成功，得到 %d：%s", recorder.Code, recorder.Body.String())
	}
	data, err := os.ReadFile(path)
	if err != nil || !strings.Contains(string(data), "3307") {
		t.Fatalf("新配置应已落盘：%v %s", err, data)
	}
}

// 配置错误导致服务起不来：文件回滚到旧内容，接口把失败详情抛出。
func TestDatabaseConfigRollsBackOnFailedRestart(t *testing.T) {
	a := databaseConfigTestAPI(t, errors.New("exit status 1"))
	root := a.databases.root
	path := filepath.Join(root, "server/mysql/my.cnf")
	old := "[mysqld]\nport=3306\n"
	if err := os.WriteFile(path, []byte(old), 0600); err != nil {
		t.Fatal(err)
	}
	a.services.run = func(_ context.Context, args ...string) ([]byte, error) {
		if len(args) == 0 {
			return nil, nil
		}
		switch args[0] {
		case "list-unit-files", "list-units":
			return []byte("sera-mysql.service enabled enabled\n"), nil
		case "restart":
			return []byte("Job for sera-mysql.service failed"), errors.New("exit status 1")
		}
		return []byte(""), nil
	}
	body := `{"content":"[mysqld]\nthis is broken\n"}`
	recorder := httptest.NewRecorder()
	a.databasesHandler(recorder, configRequest("POST", "/v1/databases/mysql/config", body))
	if recorder.Code != http.StatusConflict {
		t.Fatalf("重启失败应返回 409，得到 %d：%s", recorder.Code, recorder.Body.String())
	}
	data, err := os.ReadFile(path)
	if err != nil || string(data) != old {
		t.Fatalf("失败后应回滚旧配置：%v %s", err, data)
	}
	if !strings.Contains(recorder.Body.String(), "回滚") {
		t.Fatalf("错误信息应说明已回滚：%s", recorder.Body.String())
	}
}

// 不参与配置管理的引擎与未安装的引擎要有明确错误。
func TestDatabaseConfigUnsupportedEngine(t *testing.T) {
	a := databaseConfigTestAPI(t, nil)
	recorder := httptest.NewRecorder()
	a.databasesHandler(recorder, configRequest("GET", "/v1/databases/sqlite/config", ""))
	if recorder.Code != http.StatusConflict {
		t.Fatalf("sqlite 应拒绝，得到 %d", recorder.Code)
	}
	recorder = httptest.NewRecorder()
	a.databasesHandler(recorder, configRequest("GET", "/v1/databases/mariadb/config", ""))
	if recorder.Code != http.StatusNotFound {
		t.Fatalf("未安装的引擎应 404，得到 %d", recorder.Code)
	}
}
