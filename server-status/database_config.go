package main

// 数据库配置文件在线编辑：读 + 写。
//
// 写入的语义与站点配置一致：快照 → 写新内容 → 重启服务 → 校验运行状态，
// 失败就回滚文件并再次重启，把失败详情（status + journal 尾巴）抛回给调用方。
// 各引擎没有统一的「配置语法校验」入口（MySQL 8 的 --validate-config 例外），
// 所以统一用「重启验证」兜底，语义对 MySQL 之外的四家也成立。

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"syscall"
	"time"
)

const (
	databaseConfigMaxBytes = 1 << 19 // 512 KB，my.cnf/redis.conf 量级绰绰有余
	databaseConfigRestartTimeout = 90 * time.Second
)

// databaseConfigPath 返回引擎主配置文件路径；不参与配置管理的引擎返回空串。
func (dm *databaseManager) databaseConfigPath(engine string) string {
	switch engine {
	case "mysql":
		return filepath.Join(dm.root, "server/mysql/my.cnf")
	case "mariadb":
		return filepath.Join(dm.root, "server/mariadb/my.cnf")
	case "postgresql":
		return filepath.Join(dm.root, "server/postgresql/data/postgresql.conf")
	case "redis":
		return filepath.Join(dm.root, "server/redis/etc/redis.conf")
	case "valkey":
		return filepath.Join(dm.root, "server/valkey/valkey.conf")
	}
	return ""
}

// writeDatabaseConfigFile 以临时文件 + rename 原子写配置，并保留原文件的
// 属主与权限（面板单元以 root 跑，umask 0077 会让新文件变 0600，必须显式修）。
func writeDatabaseConfigFile(path, content string, info os.FileInfo) error {
	dir := filepath.Dir(path)
	tmp, err := os.CreateTemp(dir, ".sera-dbconf-*")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	cleanup := func() { _ = os.Remove(tmpPath) }
	if _, err := tmp.WriteString(content); err != nil {
		tmp.Close()
		cleanup()
		return err
	}
	if err := tmp.Close(); err != nil {
		cleanup()
		return err
	}
	mode := os.FileMode(0600)
	uid, gid := -1, -1
	if info != nil {
		mode = info.Mode().Perm()
		if stat, ok := info.Sys().(*syscall.Stat_t); ok {
			uid, gid = int(stat.Uid), int(stat.Gid)
		}
	}
	if err := os.Chmod(tmpPath, mode); err != nil {
		cleanup()
		return err
	}
	if uid >= 0 && gid >= 0 {
		if err := os.Chown(tmpPath, uid, gid); err != nil {
			cleanup()
			return err
		}
	}
	if err := os.Rename(tmpPath, path); err != nil {
		cleanup()
		return err
	}
	return nil
}

// databaseConfigHandler 处理 GET/POST /v1/databases/{engine}/config。
func (a *api) databaseConfigHandler(w http.ResponseWriter, r *http.Request, engine string) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	path := a.databases.databaseConfigPath(engine)
	if path == "" {
		http.Error(w, "此引擎不提供配置文件修改", http.StatusConflict)
		return
	}
	switch r.Method {
	case http.MethodGet:
		content, err := os.ReadFile(path)
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				http.Error(w, "配置文件不存在（可能尚未安装）", http.StatusNotFound)
				return
			}
			http.Error(w, "配置文件不可读", http.StatusConflict)
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_ = json.NewEncoder(w).Encode(struct {
			Path    string `json:"path"`
			Content string `json:"content"`
		}{path, string(content)})
		return
	case http.MethodPost:
		if !a.software.beginServiceAction() {
			http.Error(w, "另一个软件操作正在进行", http.StatusConflict)
			return
		}
		defer a.software.endServiceAction()
		var input struct {
			Content string `json:"content"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, databaseConfigMaxBytes)).Decode(&input); err != nil {
			http.Error(w, "配置内容无效", http.StatusBadRequest)
			return
		}
		old, err := os.ReadFile(path)
		if err != nil {
			http.Error(w, "配置文件不可读，拒绝覆盖", http.StatusConflict)
			return
		}
		info, _ := os.Stat(path)
		if err := writeDatabaseConfigFile(path, input.Content, info); err != nil {
			http.Error(w, "配置写入失败："+err.Error(), http.StatusConflict)
			return
		}
		spec, _ := findSoftware(engine)
		restart := func() error {
			ctx, cancel := context.WithTimeout(r.Context(), databaseConfigRestartTimeout)
			defer cancel()
			return a.applyServiceAction(ctx, spec.unit, "restart")
		}
		if err := restart(); err != nil {
			// 回滚：恢复旧内容并再重启一次，尽量把服务救活。
			if restoreErr := writeDatabaseConfigFile(path, string(old), info); restoreErr != nil {
				err = errors.New(err.Error() + "；且回滚写入失败：" + restoreErr.Error())
			}
			if rollbackErr := restart(); rollbackErr != nil {
				err = errors.New(err.Error() + "；回滚重启也失败：" + rollbackErr.Error())
			}
			http.Error(w, "配置已回滚，服务没能用新配置启动："+err.Error(), http.StatusConflict)
			return
		}
		w.WriteHeader(http.StatusNoContent)
		return
	default:
		w.Header().Set("Allow", "GET, POST")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

// databaseActionHandler 处理 POST /v1/databases/{engine}/action：
// 数据库服务的启动/停止/重启。动作白名单 + applyServiceAction 的统一校验
// （面板管理范围、超时、错误裁剪）都在那里，这里只负责选对 unit。
func (a *api) databaseActionHandler(w http.ResponseWriter, r *http.Request, engine string) {
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", "POST")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if _, ok := databaseSpecByID(engine); !ok && !keyValueEngine(engine) {
		http.NotFound(w, r)
		return
	}
	spec, ok := findSoftware(engine)
	if !ok {
		http.Error(w, "此引擎没有对应的服务单元", http.StatusConflict)
		return
	}
	var input struct {
		Action string `json:"action"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&input); err != nil {
		http.Error(w, "参数无效", http.StatusBadRequest)
		return
	}
	switch input.Action {
	case "start", "stop", "restart":
	default:
		http.Error(w, "action 只支持 start / stop / restart", http.StatusBadRequest)
		return
	}
	if !a.software.beginServiceAction() {
		http.Error(w, "另一个软件操作正在进行", http.StatusConflict)
		return
	}
	defer a.software.endServiceAction()
	ctx, cancel := context.WithTimeout(r.Context(), databaseConfigRestartTimeout)
	defer cancel()
	if err := a.applyServiceAction(ctx, spec.unit, input.Action); err != nil {
		http.Error(w, err.Error(), http.StatusConflict)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
