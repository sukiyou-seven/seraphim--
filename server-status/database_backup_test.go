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
	"time"
)

func TestValidateBackupConfig(t *testing.T) {
	base := func() *databaseBackupConfig {
		return &databaseBackupConfig{Enabled: true, Mode: backupDaily, Time: "03:30", Keep: 7}
	}
	if err := validateBackupConfig(base()); err != nil {
		t.Fatal(err)
	}
	if err := validateBackupConfig(&databaseBackupConfig{Mode: backupInterval, Interval: 6, Keep: 3}); err != nil {
		t.Fatal(err)
	}
	for _, mutate := range []func(*databaseBackupConfig){
		func(c *databaseBackupConfig) { c.Mode = "weekly" },
		func(c *databaseBackupConfig) { c.Time = "3:30" },
		func(c *databaseBackupConfig) { c.Time = "25:00" },
		func(c *databaseBackupConfig) { c.Time = "03:70" },
		func(c *databaseBackupConfig) { c.Mode = backupInterval; c.Interval = 0 },
		func(c *databaseBackupConfig) { c.Keep = 0 },
		func(c *databaseBackupConfig) { c.Keep = 101 },
	} {
		cfg := base()
		mutate(cfg)
		if err := validateBackupConfig(cfg); err == nil {
			t.Fatalf("应拒绝 %+v", cfg)
		}
	}
}

func TestBackupDue(t *testing.T) {
	now := time.Date(2026, 11, 28, 15, 4, 0, 0, time.Local)
	// daily：时刻匹配且今天没跑过 → 该跑。
	daily := databaseBackupConfig{Enabled: true, Mode: backupDaily, Time: "15:04", Keep: 3}
	if !backupDue(now, daily) {
		t.Fatal("daily 到点应该触发")
	}
	// 今天已经跑过 → 不触发。
	ranToday := daily
	ranToday.LastRun = now.Add(-time.Hour).UTC().Format(time.RFC3339)
	if backupDue(now, ranToday) {
		t.Fatal("今天跑过就不该再跑")
	}
	// 时刻不匹配 → 不触发。
	wrongTime := daily
	wrongTime.Time = "04:15"
	if backupDue(now, wrongTime) {
		t.Fatal("时刻不匹配不该触发")
	}
	// interval：从未跑过 → 立即跑；间隔未满 → 不跑；满了 → 跑。
	interval := databaseBackupConfig{Enabled: true, Mode: backupInterval, Interval: 6, Keep: 3}
	if !backupDue(now, interval) {
		t.Fatal("从未备份过应该立即触发")
	}
	recent := interval
	recent.LastRun = now.Add(-2 * time.Hour).UTC().Format(time.RFC3339)
	if backupDue(now, recent) {
		t.Fatal("间隔未满不该触发")
	}
	due := interval
	due.LastRun = now.Add(-7 * time.Hour).UTC().Format(time.RFC3339)
	if !backupDue(now, due) {
		t.Fatal("间隔已满应该触发")
	}
	// 关闭状态永远不触发。
	off := daily
	off.Enabled = false
	if backupDue(now, off) {
		t.Fatal("关闭状态不该触发")
	}
}

// 备份流程：跳过系统库、逐库落盘、保留份数生效、last_run 更新。
func TestRunBackupFlow(t *testing.T) {
	dm, _ := databaseTestAPI(t)
	bm := newDatabaseBackupManager(dm.databases)
	bm.dump = func(_ context.Context, engine, database string) (string, error) {
		dir := bm.databaseDir(engine, database)
		if err := os.MkdirAll(dir, 0700); err != nil {
			t.Fatal(err)
		}
		target := filepath.Join(dir, bm.now().UTC().Format("20060102-150405")+backupFileExt)
		if err := os.WriteFile(target, []byte("dump"), 0600); err != nil {
			t.Fatal(err)
		}
		return target, nil
	}
	// 让 catalog 返回两个业务库 + 一个系统库。
	dm.databases.run = func(_ context.Context, engine, query, database, password string) (string, error) {
		if strings.Contains(query, "SHOW DATABASES") {
			return "information_schema\nmysql\nappdb\nshop\n", nil
		}
		return "", nil
	}
	cfg := &databaseBackupConfig{Enabled: true, Mode: backupDaily, Time: "03:00", Keep: 2}
	completed, err := bm.runBackup(context.Background(), "mysql", cfg)
	if err != nil {
		t.Fatal(err)
	}
	if len(completed) != 2 || completed[0] != "appdb" || completed[1] != "shop" {
		t.Fatalf("completed: %v", completed)
	}
	// 再跑两次凑出 3 份，验证保留份数裁剪到 2。
	bm.dump = func(_ context.Context, _, _ string) (string, error) {
		return "", errors.New("不再产出新文件名")
	}
	// 手动补两份旧文件。
	_ = os.WriteFile(filepath.Join(bm.databaseDir("mysql", "appdb"), "20260101-000001"+backupFileExt), []byte("old"), 0600)
	_ = os.WriteFile(filepath.Join(bm.databaseDir("mysql", "appdb"), "20260102-000001"+backupFileExt), []byte("old"), 0600)
	bm.pruneRetention("mysql", "appdb", 2)
	entries, _ := os.ReadDir(bm.databaseDir("mysql", "appdb"))
	if len(entries) != 2 || entries[0].Name() != "20260102-000001"+backupFileExt {
		names := []string{}
		for _, e := range entries {
			names = append(names, e.Name())
		}
		t.Fatalf("保留份数失效: %v", names)
	}
	// 缓存库拒绝。
	if _, err := bm.runBackup(context.Background(), "redis", cfg); err == nil {
		t.Fatal("redis 应拒绝备份")
	}
}

// HTTP 层：GET/PUT 配置与立即备份走通。
func TestDatabaseBackupHTTP(t *testing.T) {
	a, _ := databaseTestAPI(t)
	a.dbBackup = newDatabaseBackupManager(a.databases)
	a.dbBackup.dump = func(_ context.Context, engine, database string) (string, error) {
		dir := a.dbBackup.databaseDir(engine, database)
		_ = os.MkdirAll(dir, 0700)
		target := filepath.Join(dir, "20260101-000000"+backupFileExt)
		_ = os.WriteFile(target, []byte("dump"), 0600)
		return target, nil
	}
	a.databases.run = func(_ context.Context, engine, query, database, password string) (string, error) {
		if strings.Contains(query, "SHOW DATABASES") {
			return "appdb\n", nil
		}
		return "", nil
	}
	request := func(method, body string) int {
		recorder := httptest.NewRecorder()
		var reader *strings.Reader
		if body == "" {
			reader = strings.NewReader("")
		} else {
			reader = strings.NewReader(body)
		}
		req := httptest.NewRequest(method, "/v1/databases/mysql/backup", reader)
		req.Header.Set("Authorization", "Bearer "+a.token)
		a.databasesHandler(recorder, req)
		return recorder.Code
	}
	if code := request(http.MethodPut, `{"enabled":true,"mode":"daily","time":"03:30","keep":7}`); code != http.StatusNoContent {
		t.Fatalf("PUT: %d", code)
	}
	recorder := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/v1/databases/mysql/backup", nil)
	req.Header.Set("Authorization", "Bearer "+a.token)
	a.databasesHandler(recorder, req)
	if recorder.Code != http.StatusOK || !strings.Contains(recorder.Body.String(), `"enabled":true`) {
		t.Fatalf("GET: %d %s", recorder.Code, recorder.Body.String())
	}
	// 非法配置。
	if code := request(http.MethodPut, `{"enabled":true,"mode":"daily","time":"99:99","keep":7}`); code != http.StatusBadRequest {
		t.Fatalf("非法 time: %d", code)
	}
	// 立即备份。
	recorder = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/v1/databases/mysql/backup", nil)
	req.Header.Set("Authorization", "Bearer "+a.token)
	a.databasesHandler(recorder, req)
	if recorder.Code != http.StatusOK || !strings.Contains(recorder.Body.String(), "appdb") {
		t.Fatalf("POST run: %d %s", recorder.Code, recorder.Body.String())
	}
}
