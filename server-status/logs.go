package main

// 日志模块：把面板管理的所有日志收进一个列表——网站访问/错误（nginx-*）、
// 项目输出（logs/projects）、数据库（logs/mysql、logs/redis）、面板自身
// （sera.log）与软件安装（software-*.log）。
//
// 列表接口扫描 logs 目录按类别归类；内容接口只返回文件末尾的 N 字节——
// 项目日志上过 70MB，整读是找死，tail 是唯一正确姿势。

import (
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

const (
	logsTailDefault = 64 << 10 // 64 KB
	logsTailMax     = 512 << 10
)

type logEntry struct {
	Name     string `json:"name"`
	Category string `json:"category"`
	Path     string `json:"path"`
	Size     int64  `json:"size"`
	Modified string `json:"modified"`
}

// logCategories 决定前端分组的展示顺序，没进表的类别排最后（按字典序）。
var logCategories = []string{"网站", "项目", "数据库", "面板", "软件"}

func logCategoryOrder(category string) int {
	for i, name := range logCategories {
		if name == category {
			return i
		}
	}
	return len(logCategories)
}

// classifyLog 按文件名归类 logs 根下的散日志。
func classifyLog(name string) string {
	switch {
	case name == "sera.log":
		return "面板"
	case strings.HasPrefix(name, "software-"):
		return "软件"
	case strings.HasPrefix(name, "nginx-"):
		return "网站"
	default:
		return "其他"
	}
}

// collectLogs 扫描 logs 目录（含一层子目录），产出全部 .log 的归类列表。
func collectLogs(root string) []logEntry {
	logsDir := filepath.Join(root, "logs")
	var items []logEntry
	entries, err := os.ReadDir(logsDir)
	if err != nil {
		return items
	}
	appendEntry := func(path, category string) {
		info, err := os.Stat(path)
		if err != nil || !info.Mode().IsRegular() || !strings.HasSuffix(path, ".log") {
			return
		}
		items = append(items, logEntry{
			Name:     filepath.Base(path),
			Category: category,
			Path:     path,
			Size:     info.Size(),
			Modified: info.ModTime().UTC().Format(time.RFC3339),
		})
	}
	for _, entry := range entries {
		if entry.IsDir() {
			// 子目录按目录名归类（projects → 项目，mysql/redis → 数据库）。
			category := map[string]string{
				"projects": "项目",
				"mysql":    "数据库",
				"mariadb":  "数据库",
				"redis":    "数据库",
				"valkey":   "数据库",
				"nginx":    "网站",
				"apache":   "网站",
			}[entry.Name()]
			if category == "" {
				category = entry.Name()
			}
			sub, err := os.ReadDir(filepath.Join(logsDir, entry.Name()))
			if err != nil {
				continue
			}
			for _, file := range sub {
				if file.IsDir() {
					continue
				}
				appendEntry(filepath.Join(logsDir, entry.Name(), file.Name()), category)
			}
			continue
		}
		appendEntry(filepath.Join(logsDir, entry.Name()), classifyLog(entry.Name()))
	}
	sort.Slice(items, func(i, j int) bool {
		if ci, cj := logCategoryOrder(items[i].Category), logCategoryOrder(items[j].Category); ci != cj {
			return ci < cj
		}
		return items[i].Name < items[j].Name
	})
	return items
}

// logsPathAllowed 只放行 logs 目录里的普通文件。Clean 之后必须仍在
// logs/ 前缀之下，软链落地（数据盘）不影响前缀判定。
func logsPathAllowed(root, path string) (string, bool) {
	logsDir := filepath.Join(root, "logs")
	clean := filepath.Clean(path)
	if clean == logsDir || !strings.HasPrefix(clean, logsDir+string(filepath.Separator)) {
		return "", false
	}
	return clean, true
}

func (a *api) logsHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if !a.authorized(r) {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	switch r.Method {
	case http.MethodGet:
		if strings.HasSuffix(r.URL.Path, "/content") {
			a.logsContentHandler(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_ = json.NewEncoder(w).Encode(struct {
			Items []logEntry `json:"items"`
		}{collectLogs("/www/seraphim")})
	default:
		w.Header().Set("Allow", "GET")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

// logsContentHandler 返回日志文件的末尾 N 字节。带 truncated 标记，
// 前端据此提示「只显示了最后一段」。
func (a *api) logsContentHandler(w http.ResponseWriter, r *http.Request) {
	path, ok := logsPathAllowed("/www/seraphim", r.URL.Query().Get("path"))
	if !ok {
		http.Error(w, "日志路径超出范围", http.StatusBadRequest)
		return
	}
	info, err := os.Stat(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			http.Error(w, "日志文件不存在", http.StatusNotFound)
			return
		}
		http.Error(w, "日志文件不可读", http.StatusConflict)
		return
	}
	if !info.Mode().IsRegular() {
		http.Error(w, "不是普通文件", http.StatusBadRequest)
		return
	}
	tail := int64(logsTailDefault)
	if raw := r.URL.Query().Get("tail"); raw != "" {
		parsed, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || parsed <= 0 {
			http.Error(w, "tail 参数无效", http.StatusBadRequest)
			return
		}
		if parsed > logsTailMax {
			parsed = logsTailMax
		}
		tail = parsed
	}
	file, err := os.Open(path)
	if err != nil {
		http.Error(w, "日志文件不可读", http.StatusConflict)
		return
	}
	defer file.Close()
	offset := int64(0)
	truncated := info.Size() > tail
	if truncated {
		offset = info.Size() - tail
	}
	if _, err := file.Seek(offset, 0); err != nil {
		http.Error(w, "日志定位失败", http.StatusConflict)
		return
	}
	data := make([]byte, tail)
	read, err := file.Read(data)
	if err != nil && read == 0 {
		http.Error(w, "日志读取失败", http.StatusConflict)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(struct {
		Path      string `json:"path"`
		Size      int64  `json:"size"`
		Truncated bool   `json:"truncated"`
		Content   string `json:"content"`
	}{path, info.Size(), truncated, string(data[:read])})
}
