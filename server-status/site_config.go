package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"strings"
	"time"
)

// siteConfigLimit 是单个站点配置的上限。nginx 的 server 块再怎么写也到不了这个量级，
// 超过就说明请求有问题（或者有人在往里面塞垃圾），没必要读进内存。
const siteConfigLimit = 512 << 10

type siteConfigDocument struct {
	Provider string `json:"provider"`
	ID       string `json:"id"`
	Path     string `json:"path"`
	Content  string `json:"content"`
	// Custom 表示这份文件是人工维护的：元数据保存不会再覆盖它。
	Custom bool `json:"custom"`
	// Enabled 与 Editable 分开：停用的站点没有配置文件，
	// 界面要能说清「先启用再改」而不是显示一个空白编辑器。
	Enabled  bool `json:"enabled"`
	Editable bool `json:"editable"`
}

func (sm *siteManager) configDocument(item site, content string) siteConfigDocument {
	return siteConfigDocument{
		Provider: item.Provider,
		ID:       item.ID,
		Path:     sm.confPath(item.Provider, item.ID),
		Content:  content,
		Custom:   item.CustomConf,
		Enabled:  item.Enabled,
		Editable: item.Enabled,
	}
}

// readConfig 读取站点自己的配置文件。站点停用时配置文件本来就不存在，返回空内容而不是报错。
func (sm *siteManager) readConfig(provider, id string) (siteConfigDocument, error) {
	item, err := sm.read(provider, id)
	if err != nil {
		return siteConfigDocument{}, err
	}
	data, err := os.ReadFile(sm.confPath(provider, id))
	if errors.Is(err, os.ErrNotExist) {
		return sm.configDocument(item, ""), nil
	}
	if err != nil {
		return siteConfigDocument{}, err
	}
	return sm.configDocument(item, string(data)), nil
}

func validateSiteConfigInput(content string) error {
	if strings.TrimSpace(content) == "" {
		return errors.New("配置内容不能为空")
	}
	if len(content) > siteConfigLimit {
		return errors.New("配置内容过大（上限 512 KiB）")
	}
	if strings.ContainsRune(content, '\x00') {
		return errors.New("配置内容包含非法字符")
	}
	return nil
}

// writeConfig 写入人工编辑的配置：先备份、再校验语法、再重载。
// 校验失败时把文件恢复原样，用户看到的还是上一次能用的配置。
func (sm *siteManager) writeConfig(provider, id, content string) (siteConfigDocument, error) {
	if err := validateSiteConfigInput(content); err != nil {
		return siteConfigDocument{}, err
	}
	if !sm.software.beginServiceAction() {
		return siteConfigDocument{}, errors.New("另一个软件操作正在进行")
	}
	defer sm.software.endServiceAction()
	sm.mu.Lock()
	defer sm.mu.Unlock()
	item, err := sm.read(provider, id)
	if err != nil {
		return siteConfigDocument{}, err
	}
	if !sm.installed(provider) {
		return siteConfigDocument{}, errors.New("请先在软件商店安装对应 Web 服务")
	}
	if !item.Enabled {
		return siteConfigDocument{}, errors.New("网站已停用：先启用网站再修改配置")
	}
	path := sm.confPath(provider, id)
	previous, err := snapshotSite(path)
	if err != nil {
		return siteConfigDocument{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	if err := atomicSiteWrite(path, []byte(content), 0644); err != nil {
		return siteConfigDocument{}, err
	}
	changed := true
	defer func() {
		if changed {
			restoreSites([]siteSnapshot{previous})
		}
	}()
	if err := sm.test(ctx, provider); err != nil {
		return siteConfigDocument{}, err
	}
	if sm.isRunning(ctx, provider) {
		if err := sm.reload(ctx, provider); err != nil {
			return siteConfigDocument{}, err
		}
	} else if err := sm.start(ctx, provider); err != nil {
		return siteConfigDocument{}, err
	}
	changed = false
	// 只有校验通过之后才打上「人工维护」的标记，否则一次失败的保存
	// 会让这个站点从此不再跟着元数据走。
	item.CustomConf = true
	if err := sm.writeMeta(item); err != nil {
		return siteConfigDocument{}, err
	}
	return sm.configDocument(item, content), nil
}

// regenerate 丢弃人工修改，按元数据重新生成站点配置。
func (sm *siteManager) regenerateConfig(provider, id string) (siteConfigDocument, error) {
	item, err := sm.read(provider, id)
	if err != nil {
		return siteConfigDocument{}, err
	}
	item.CustomConf = false
	if _, err := sm.apply(item, false, false); err != nil {
		return siteConfigDocument{}, err
	}
	return sm.readConfig(provider, id)
}

func (sm *siteManager) writeMeta(item site) error {
	// 实际路径是列表时现算的运行态字段，不写进元数据。
	item.ResolvedDocumentRoot = ""
	metadata, err := json.MarshalIndent(item, "", "  ")
	if err != nil {
		return err
	}
	return atomicSiteWrite(sm.metaPath(item.Provider, item.ID), append(metadata, '\n'), 0644)
}

// siteConfigHandler 处理 /v1/sites/{provider}/{id}/config 与 .../config/reset。
func (a *api) siteConfigHandler(w http.ResponseWriter, r *http.Request, parts []string) {
	provider, id := parts[0], parts[1]
	reset := len(parts) == 4 && parts[3] == "reset"
	fail := func(err error) {
		if errors.Is(err, os.ErrNotExist) {
			http.Error(w, "网站不存在", http.StatusNotFound)
			return
		}
		http.Error(w, err.Error(), http.StatusConflict)
	}
	respond := func(doc siteConfigDocument) {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_ = json.NewEncoder(w).Encode(doc)
	}
	if reset {
		if r.Method != http.MethodPost {
			w.Header().Set("Allow", "POST")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		doc, err := a.sites.regenerateConfig(provider, id)
		if err != nil {
			fail(err)
			return
		}
		respond(doc)
		return
	}
	switch r.Method {
	case http.MethodGet:
		doc, err := a.sites.readConfig(provider, id)
		if err != nil {
			fail(err)
			return
		}
		respond(doc)
	case http.MethodPut:
		var input struct {
			Content string `json:"content"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, siteConfigLimit+4096)).Decode(&input); err != nil {
			http.Error(w, "配置内容无效", http.StatusBadRequest)
			return
		}
		doc, err := a.sites.writeConfig(provider, id, input.Content)
		if err != nil {
			fail(err)
			return
		}
		respond(doc)
	default:
		w.Header().Set("Allow", "GET, PUT")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}
