package main

import (
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

// 数据库自动备份：SQL 引擎（mysql/mariadb/postgresql）按库导出 gzip 压缩的
// SQL 文件；缓存库（redis/valkey）不参与。调度器每 30 秒检查一次到期任务。

const (
	backupDaily    = "daily"
	backupInterval = "interval"
	backupFileExt  = ".sql.gz"
)

type databaseBackupConfig struct {
	Enabled  bool   `json:"enabled"`
	Mode     string `json:"mode"`               // daily：每天 Time 时刻；interval：每隔 Interval 小时
	Time     string `json:"time,omitempty"`     // daily 模式 "HH:MM"
	Interval int    `json:"interval,omitempty"` // interval 模式小时数，>=1
	Keep     int    `json:"keep"`               // 每个库保留多少份，>=1
	LastRun  string `json:"last_run,omitempty"` // RFC3339
}

type databaseBackupManager struct {
	dm   *databaseManager
	mu   sync.Mutex
	stop chan struct{}
	now  func() time.Time // 测试钩子
	dump func(ctx context.Context, engine, database string) (string, error) // 测试钩子
	started bool
}

func newDatabaseBackupManager(dm *databaseManager) *databaseBackupManager {
	bm := &databaseBackupManager{dm: dm, stop: make(chan struct{}), now: time.Now}
	bm.dump = bm.backupDatabase
	return bm
}

func (bm *databaseBackupManager) configPath() string {
	return filepath.Join(bm.dm.root, "server", "dbbackup.json")
}

func (bm *databaseBackupManager) load() map[string]databaseBackupConfig {
	configs := map[string]databaseBackupConfig{}
	data, err := os.ReadFile(bm.configPath())
	if err != nil {
		return configs
	}
	_ = json.Unmarshal(data, &configs)
	return configs
}

func (bm *databaseBackupManager) save(configs map[string]databaseBackupConfig) error {
	data, err := json.MarshalIndent(configs, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(bm.configPath()), 0700); err != nil {
		return err
	}
	if err := os.WriteFile(bm.configPath(), data, 0600); err != nil {
		return err
	}
	return os.Chmod(bm.configPath(), 0600)
}

func validateBackupConfig(cfg *databaseBackupConfig) error {
	if cfg.Mode != backupDaily && cfg.Mode != backupInterval {
		return errors.New("mode 只支持 daily 或 interval")
	}
	if cfg.Mode == backupDaily {
		if len(cfg.Time) != 5 || cfg.Time[2] != ':' {
			return errors.New("time 格式应为 HH:MM")
		}
		for i, ch := range cfg.Time {
			if i == 2 {
				continue
			}
			if ch < '0' || ch > '9' {
				return errors.New("time 格式应为 HH:MM")
			}
		}
		hour, minute := cfg.Time[:2], cfg.Time[3:]
		if hour > "23" || minute > "59" {
			return errors.New("time 超出范围")
		}
	} else if cfg.Interval < 1 || cfg.Interval > 720 {
		return errors.New("interval 应为 1-720 小时")
	}
	if cfg.Keep < 1 || cfg.Keep > 100 {
		return errors.New("keep 应为 1-100 份")
	}
	return nil
}

func (bm *databaseBackupManager) backupDir(engine string) string {
	return filepath.Join(bm.dm.root, "backup", "databases", engine)
}

func (bm *databaseBackupManager) databaseDir(engine, database string) string {
	return filepath.Join(bm.backupDir(engine), database)
}

// backupFiles 列出某引擎全部备份文件（含所在库），新文件在前。
func (bm *databaseBackupManager) backupFiles(engine string) []map[string]any {
	files := []map[string]any{}
	entries, err := os.ReadDir(bm.backupDir(engine))
	if err != nil {
		return files
	}
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		sub, err := os.ReadDir(filepath.Join(bm.backupDir(engine), entry.Name()))
		if err != nil {
			continue
		}
		for _, file := range sub {
			if file.Type().IsRegular() && strings.HasSuffix(file.Name(), backupFileExt) {
				info, err := file.Info()
				if err != nil {
					continue
				}
				files = append(files, map[string]any{
					"database": entry.Name(),
					"name":     file.Name(),
					"size":     info.Size(),
					"created":  info.ModTime().UTC().Format(time.RFC3339),
				})
			}
		}
	}
	sort.Slice(files, func(i, j int) bool {
		return files[i]["created"].(string) > files[j]["created"].(string)
	})
	return files
}

// pruneRetention 每个库目录只保留最新 keep 份。
func (bm *databaseBackupManager) pruneRetention(engine, database string, keep int) {
	dir := bm.databaseDir(engine, database)
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	var files []os.DirEntry
	for _, entry := range entries {
		if entry.Type().IsRegular() && strings.HasSuffix(entry.Name(), backupFileExt) {
			files = append(files, entry)
		}
	}
	sort.Slice(files, func(i, j int) bool { return files[i].Name() > files[j].Name() })
	for i, file := range files {
		if i >= keep {
			_ = os.Remove(filepath.Join(dir, file.Name()))
		}
	}
}

func systemDatabaseName(name string) bool {
	switch name {
	case "information_schema", "performance_schema", "mysql", "sys",
		"postgres", "template0", "template1":
		return true
	}
	return false
}

// backupDatabase 把单个库 dump 成 gzip 文件，返回落盘路径。
func (bm *databaseBackupManager) backupDatabase(ctx context.Context, engine, database string) (string, error) {
	var command *exec.Cmd
	switch engine {
	case "mysql", "mariadb":
		prefix := filepath.Join(bm.dm.root, "server", engine)
		binary := filepath.Join(prefix, "bin", "mysqldump")
		if engine == "mariadb" {
			binary = filepath.Join(prefix, "bin", "mariadb-dump")
		}
		args := []string{"--no-defaults", "--protocol=SOCKET",
			"--socket=" + filepath.Join(prefix, "run", engine+".sock"),
			"--user=root", "--single-transaction", "--routines", "--events",
			"--databases", database}
		if engine == "mysql" {
			args[2] = "--socket=" + filepath.Join(prefix, "run/mysql.sock")
		}
		command = exec.CommandContext(ctx, binary, args...)
		if password, err := bm.dm.mysqlPassword(); err == nil && password != "" {
			command.Env = append(os.Environ(), "MYSQL_PWD="+password)
		}
	case "postgresql":
		binary := filepath.Join(bm.dm.root, "server/postgresql/bin/pg_dump")
		command = exec.CommandContext(ctx, "runuser", "-u", "seraphim-postgres", "--", binary,
			"-h", filepath.Join(bm.dm.root, "server/postgresql/run"), "-d", database)
	default:
		return "", errors.New("缓存库（redis/valkey）不做备份，只有 SQL 数据库参与")
	}
	pipe, err := command.StdoutPipe()
	if err != nil {
		return "", err
	}
	errorBuffer := &databaseOutput{}
	command.Stderr = errorBuffer
	if err := command.Start(); err != nil {
		return "", fmt.Errorf("启动 dump 失败：%w", err)
	}
	target := filepath.Join(bm.databaseDir(engine, database),
		bm.now().UTC().Format("20060102-150405")+backupFileExt)
	if err := os.MkdirAll(filepath.Dir(target), 0700); err != nil {
		_ = command.Process.Kill()
		_ = command.Wait()
		return "", err
	}
	file, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0600)
	if err != nil {
		_ = command.Process.Kill()
		_ = command.Wait()
		return "", err
	}
	gzipWriter := gzip.NewWriter(file)
	_, copyErr := io.Copy(gzipWriter, pipe)
	closeErr := gzipWriter.Close()
	fileErr := file.Close()
	waitErr := command.Wait()
	if copyErr != nil {
		_ = os.Remove(target)
		return "", fmt.Errorf("导出中断：%w", copyErr)
	}
	if closeErr != nil || fileErr != nil {
		_ = os.Remove(target)
		return "", errors.New("备份文件写入失败")
	}
	if waitErr != nil {
		_ = os.Remove(target)
		detail := strings.TrimSpace(string(errorBuffer.data))
		if len(detail) > 600 {
			detail = detail[:600]
		}
		if detail == "" {
			detail = waitErr.Error()
		}
		return "", errors.New("dump 失败：" + detail)
	}
	return target, nil
}

// runBackup 备份一个引擎的全部业务库；返回本次成功备份的库名。
func (bm *databaseBackupManager) runBackup(ctx context.Context, engine string, cfg *databaseBackupConfig) ([]string, error) {
	if keyValueEngine(engine) {
		return nil, errors.New("缓存库（redis/valkey）不做备份，只有 SQL 数据库参与")
	}
	if err := bm.dm.ready(ctx, engine); err != nil {
		return nil, err
	}
	catalog, err := bm.dm.catalog(ctx, engine)
	if err != nil {
		return nil, err
	}
	var completed []string
	var failures []string
	for _, database := range catalog.Databases {
		if systemDatabaseName(database) {
			continue
		}
		if _, err := bm.dump(ctx, engine, database); err != nil {
			failures = append(failures, database+": "+err.Error())
			continue
		}
		bm.pruneRetention(engine, database, cfg.Keep)
		completed = append(completed, database)
	}
	bm.mu.Lock()
	configs := bm.load()
	item := configs[engine]
	item.LastRun = bm.now().UTC().Format(time.RFC3339)
	configs[engine] = item
	_ = bm.save(configs)
	bm.mu.Unlock()
	if len(failures) > 0 && len(completed) == 0 {
		return completed, errors.New(strings.Join(failures, "；"))
	}
	return completed, nil
}

// due 判断某引擎现在是否该跑备份。
func backupDue(now time.Time, cfg databaseBackupConfig) bool {
	if !cfg.Enabled {
		return false
	}
	var last time.Time
	if cfg.LastRun != "" {
		if parsed, err := time.Parse(time.RFC3339, cfg.LastRun); err == nil {
			last = parsed
		}
	}
	if cfg.Mode == backupDaily {
		if last.Local().Format("2006-01-02") == now.Local().Format("2006-01-02") {
			return false
		}
		return now.Local().Format("15:04") == cfg.Time
	}
	if last.IsZero() {
		return true
	}
	return now.Sub(last) >= time.Duration(cfg.Interval)*time.Hour
}

func (bm *databaseBackupManager) Start() {
	bm.mu.Lock()
	if bm.started {
		bm.mu.Unlock()
		return
	}
	bm.started = true
	bm.mu.Unlock()
	go func() {
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-bm.stop:
				return
			case <-ticker.C:
				bm.tick()
			}
		}
	}()
}

func (bm *databaseBackupManager) tick() {
	bm.mu.Lock()
	configs := bm.load()
	bm.mu.Unlock()
	for engine, cfg := range configs {
		if !backupDue(bm.now(), cfg) {
			continue
		}
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
		if _, err := bm.runBackup(ctx, engine, &cfg); err != nil {
			// 调度失败只记日志不打断其他引擎。
			fmt.Fprintf(os.Stderr, "auto backup %s: %v\n", engine, err)
		}
		cancel()
	}
}

// systemTasks 把数据库自动备份翻译成「计划任务」视角的条目，供 /v1/tasks/system
// 展示——调度器是面板内置的，用户在计划任务页里应该能看到它的存在。
func (bm *databaseBackupManager) systemTasks(ctx context.Context) []map[string]any {
	items := []map[string]any{}
	bm.mu.Lock()
	configs := bm.load()
	bm.mu.Unlock()
	for _, spec := range databaseSpecs {
		if !spec.manage || keyValueEngine(spec.id) {
			continue // 只有 SQL 引擎参与备份（redis/valkey 明确不备份）
		}
		softwareSpec, _ := findSoftware(spec.id)
		installed := bm.dm.software.item(ctx, softwareSpec).State == "installed"
		cfg := configs[spec.id]
		if cfg.Mode == "" {
			cfg.Mode, cfg.Time, cfg.Keep = backupDaily, "03:00", 7 // 尚未配置过的引擎显示默认计划
		}
		schedule := "每天 " + cfg.Time
		if cfg.Mode == backupInterval {
			schedule = fmt.Sprintf("每 %d 小时", cfg.Interval)
		}
		items = append(items, map[string]any{
			"id":       "db-backup-" + spec.id,
			"kind":     "db-backup",
			"engine":   spec.id,
			"name":     "数据库自动备份 · " + spec.name,
			"schedule": schedule,
			"detail":   fmt.Sprintf("保留 %d 份 · 存放于 backup/databases/%s/（文件页与数据库页均可查看/下载）", cfg.Keep, spec.id),
			"last_run": cfg.LastRun,
			"enabled":  cfg.Enabled,
			"installed": installed,
		})
	}
	return items
}

func (bm *databaseBackupManager) Close() {
	select { case <-bm.stop: default: close(bm.stop) }
}

// handleDatabaseBackup GET/PUT/POST /v1/databases/{engine}/backup
func (a *api) handleDatabaseBackup(w http.ResponseWriter, r *http.Request, engine string) {
	bm := a.dbBackup
	if bm == nil {
		http.Error(w, "备份管理器未初始化", http.StatusBadGateway)
		return
	}
	switch r.Method {
	case http.MethodGet:
		bm.mu.Lock()
		configs := bm.load()
		bm.mu.Unlock()
		cfg := configs[engine]
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"enabled":  cfg.Enabled,
			"mode":     cfg.Mode,
			"time":     cfg.Time,
			"interval": cfg.Interval,
			"keep":     cfg.Keep,
			"last_run": cfg.LastRun,
			"files":    bm.backupFiles(engine),
		})
	case http.MethodPut:
		var input struct {
			Enabled  *bool   `json:"enabled"`
			Mode     *string `json:"mode"`
			Time     *string `json:"time"`
			Interval *int    `json:"interval"`
			Keep     *int    `json:"keep"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<10)).Decode(&input); err != nil {
			http.Error(w, "invalid backup JSON", http.StatusBadRequest)
			return
		}
		bm.mu.Lock()
		configs := bm.load()
		cfg := configs[engine]
		bm.mu.Unlock()
		if input.Enabled != nil {
			cfg.Enabled = *input.Enabled
		}
		if input.Mode != nil {
			cfg.Mode = *input.Mode
		}
		if input.Time != nil {
			cfg.Time = *input.Time
		}
		if input.Interval != nil {
			cfg.Interval = *input.Interval
		}
		if input.Keep != nil {
			cfg.Keep = *input.Keep
		}
		if cfg.Mode == "" {
			cfg.Mode = backupDaily
		}
		if cfg.Keep == 0 {
			cfg.Keep = 7
		}
		if err := validateBackupConfig(&cfg); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		if !cfg.Enabled {
			// 关闭时保留配置参数（用户可能只是暂停），只清掉调度状态语义。
			cfg.Enabled = false
		}
		bm.mu.Lock()
		configs[engine] = cfg
		err := bm.save(configs)
		bm.mu.Unlock()
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	case http.MethodPost:
		if !keyValueEngine(engine) {
			if err := bm.dm.ready(r.Context(), engine); err != nil {
				http.Error(w, err.Error(), http.StatusConflict)
				return
			}
		}
		bm.mu.Lock()
		configs := bm.load()
		cfg := configs[engine]
		bm.mu.Unlock()
		ctx, cancel := context.WithTimeout(r.Context(), 30*time.Minute)
		defer cancel()
		databases, err := bm.runBackup(ctx, engine, &cfg)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadGateway)
			return
		}
		if len(databases) == 0 {
			http.Error(w, "没有可备份的业务数据库", http.StatusConflict)
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"databases": databases,
			"files":     bm.backupFiles(engine),
		})
	default:
		w.Header().Set("Allow", "GET, PUT, POST")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}
