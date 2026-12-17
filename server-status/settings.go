package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// 「服务器设置」模块。目前管两件事：
//
//  1. 给出机器上真实的磁盘/挂载点情况（状态页的磁盘列表 + 未挂载的块设备），
//     供挑迁移目标用；
//  2. 把面板的存储根目录（默认 /www/seraphim）迁到另一块磁盘上。
//
// 迁移不搬运单元文件、不改任何硬编码路径：数据整体拷到新位置之后，
// 把旧目录换成指向新位置的符号链接，所有 ExecStart=/www/seraphim/...
// 的单元原样可用。这是有意选符号链接而不是改配置——配置里散落的
// /www/seraphim 太多了，漏改一处就是一个读不到的文件。

type mountUsage struct {
	Device         string  `json:"device"`
	Mountpoint     string  `json:"mountpoint"`
	Filesystem     string  `json:"filesystem"`
	TotalBytes     uint64  `json:"total_bytes"`
	AvailableBytes uint64  `json:"available_bytes"`
	UsedBytes      uint64  `json:"used_bytes"`
	UsagePercent   float64 `json:"usage_percent"`
}

type blockDevice struct {
	Name       string `json:"name"`
	SizeBytes  uint64 `json:"size_bytes"`
	Mounted    bool   `json:"mounted"`
	Mountpoint string `json:"mountpoint,omitempty"`
}

type settingsDocument struct {
	Root     string        `json:"root"`
	Resolved string        `json:"resolved"`
	Symlink  bool          `json:"symlink"`
	DataRoot string        `json:"data_root"`
	Disks    []mountUsage  `json:"disks"`
	Devices  []blockDevice `json:"devices"`
}

type settingsManager struct {
	root     string
	dataRoot string
	software *softwareManager

	// 测试钩子。
	deviceIdentity func(string) (uint64, bool)
	mountsText     func() (string, error)
	partitions   func() (string, error)
	statfs       func(string, *syscall.Statfs_t) error
	evalSymlinks func(string) (string, error)
	// timeNow 在测试里固定备份目录名。
	timeNow func() time.Time
}

func newSettingsManager(root string, software *softwareManager) *settingsManager {
	return &settingsManager{
		root:         root,
		software:     software,
		mountsText:   func() (string, error) { return readText("/proc/mounts") },
		partitions:   func() (string, error) { return readText("/proc/partitions") },
		statfs:       syscall.Statfs,
		evalSymlinks: filepath.EvalSymlinks,
		timeNow:      time.Now,
	}
}

func (st *settingsManager) document() settingsDocument {
	doc := settingsDocument{Root: st.root, DataRoot: st.currentDataRoot(),
		Disks: []mountUsage{}, Devices: []blockDevice{}}
	if st.statfs == nil || st.mountsText == nil { // 极老的测试桩直接构造管理器。
		return doc
	}
	if target, err := os.Readlink(st.root); err == nil {
		doc.Symlink = true
		if !filepath.IsAbs(target) {
			target = filepath.Join(filepath.Dir(st.root), target)
		}
		doc.Resolved = target
	} else {
		doc.Resolved = st.root
	}
	if text, err := st.mountsText(); err == nil {
		doc.Disks = st.filesystems(string(text))
	}
	if st.partitions != nil {
		if text, err := st.partitions(); err == nil {
			doc.Devices = st.devices(string(text), doc.Disks)
		}
	}
	return doc
}

// filesystems 按 statfs 的文件系统标识去重，同一块盘（bind mount、
// 设备别名、btrfs 子卷）只报一次，不同盘各报各的。
func (st *settingsManager) filesystems(mountsText string) []mountUsage {
	identity := st.deviceIdentity
	if identity == nil {
		identity = deviceIdentity
	}
	seen := make(map[uint64]bool)
	seenDevice := make(map[string]bool)
	result := []mountUsage{}
	for _, item := range parseMounts(mountsText) {
		if key, ok := identity(item.path); ok {
			if seen[key] {
				continue
			}
			seen[key] = true
		} else {
			// 网络盘、权限受限或挂载刚消失时可能拿不到 st_dev。此时退回按设备名
			// 去重继续列出，不能因为一次探测失败就把整块盘从列表里丢掉。
			if seenDevice[item.device] {
				continue
			}
			seenDevice[item.device] = true
		}
		var stats syscall.Statfs_t
		if st.statfs(item.path, &stats) != nil {
			continue
		}
		total := stats.Blocks * uint64(stats.Bsize)
		if total == 0 {
			continue
		}
		free := stats.Bfree * uint64(stats.Bsize)
		available := stats.Bavail * uint64(stats.Bsize)
		if free > total {
			free = total
		}
		if available > total {
			available = total
		}
		used := total - free
		result = append(result, mountUsage{item.device, item.path, item.fs,
			total, available, used, percent(used, total)})
	}
	return result
}

// devices 列出真实块设备（磁盘和分区），并标注是否已挂载——
// 「程序只看到一块磁盘」最常见的原因是第二块盘压根没挂载，
// 这里把它亮出来，用户才知道要先 mount 再迁移。
// deviceNames 返回设备在 /proc/partitions 里可能的名称。
// /dev/mapper/vg-lv、/dev/disk/by-uuid/... 都是符号链接，解析后才能和
// partitions 里的 dm-0 / sda1 对上；解析失败时保留原始名称。
func deviceNames(device string, resolve func(string) (string, error)) []string {
	names := []string{strings.TrimPrefix(device, "/dev/")}
	if resolve != nil {
		if target, err := resolve(device); err == nil {
			name := strings.TrimPrefix(target, "/dev/")
			if name != "" && name != names[0] {
				names = append(names, name)
			}
		}
	}
	return names
}

func (st *settingsManager) devices(partitionsText string, disks []mountUsage) []blockDevice {
	mountedByDevice := make(map[string]string)
	record := func(device, mountpoint string) {
		if device == "" {
			return
		}
		for _, name := range deviceNames(device, st.evalSymlinks) {
			if _, ok := mountedByDevice[name]; !ok {
				mountedByDevice[name] = mountpoint
			}
		}
	}
	for _, disk := range disks {
		record(disk.Device, disk.Mountpoint)
	}
	// 挂载表里可能有被 filesystems 按文件系统去重跳过的挂载点；直接从原始
	// 挂载表再补一遍，避免已挂载的分区全被标成“未挂载”。
	if st.mountsText != nil {
		if text, err := st.mountsText(); err == nil {
			for _, item := range parseMounts(text) {
				record(item.device, item.path)
			}
		}
	}
	result := []blockDevice{}
	for _, line := range strings.Split(partitionsText, "\n") {
		fields := strings.Fields(line)
		// 首行是表头，数据行是 major minor #blocks name。
		if len(fields) != 4 {
			continue
		}
		name := fields[3]
		if name == "name" || strings.HasPrefix(name, "loop") ||
			strings.HasPrefix(name, "ram") || strings.HasPrefix(name, "zram") ||
			strings.HasPrefix(name, "fd") || strings.HasPrefix(name, "sr") {
			continue
		}
		blocks, err := strconv.ParseUint(fields[2], 10, 64)
		if err != nil {
			continue
		}
		device := blockDevice{Name: name, SizeBytes: blocks * 1024}
		if mountpoint, ok := mountedByDevice[name]; ok {
			device.Mounted, device.Mountpoint = true, mountpoint
		}
		result = append(result, device)
	}
	return result
}

// managedUnits 列出当前活跃的 sera-* 单元——面板创建的服务（Web、PHP、
// 数据库、项目、计划任务）统一以 sera- 开头，面板自身（server-status）
// 不在内，迁移过程中它必须活着完成收尾。
func (st *settingsManager) managedUnits(ctx context.Context) ([]string, error) {
	if st.software == nil || st.software.systemctl == nil {
		return nil, nil
	}
	output, err := st.software.systemctl(ctx, "list-units", "--type=service", "--no-legend", "--plain")
	if err != nil {
		return nil, err
	}
	var units []string
	for _, line := range strings.Split(string(output), "\n") {
		fields := strings.Fields(line)
		if len(fields) < 3 || !strings.HasPrefix(fields[0], "sera-") || fields[2] != "active" {
			continue
		}
		units = append(units, fields[0])
	}
	return units, nil
}

var forbiddenRoots = []string{"/proc", "/sys", "/dev", "/run"}

func readText(path string) (string, error) {
	data, err := os.ReadFile(path)
	return string(data), err
}

func (st *settingsManager) currentDataRoot() string {
	if st.dataRoot != "" {
		return filepath.Clean(st.dataRoot)
	}
	return filepath.Clean(st.root)
}

func (st *settingsManager) validateDataRoot(target string) error {
	if !filepath.IsAbs(target) {
		return errors.New("数据目录必须是绝对路径")
	}
	if target == "/" {
		return errors.New("数据目录不能是 /")
	}
	if strings.ContainsAny(target, " \t\r\n'\"") {
		return errors.New("数据目录不能包含空格或引号")
	}
	if target == st.currentDataRoot() {
		return nil
	}
	if strings.HasPrefix(target, st.root+"/") {
		return errors.New("数据目录不能放在服务端程序目录里")
	}
	for _, base := range forbiddenRoots {
		if target == base || strings.HasPrefix(target, base+"/") {
			return fmt.Errorf("不能使用 %s 下的位置", base)
		}
	}
	return nil
}

// copyTree 把 src 整体拷到 dst，保留目录/文件权限、软链接、属主与修改时间。
// 面板以 root 运行，Lchown 能落准；非 root 测试环境里属主本来就是自己，同样成功。
func copyTree(src, dst string) error {
	return filepath.Walk(src, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		relative, err := filepath.Rel(src, path)
		if err != nil {
			return err
		}
		destination := filepath.Join(dst, relative)
		switch {
		case info.Mode()&os.ModeSymlink != 0:
			link, err := os.Readlink(path)
			if err != nil {
				return err
			}
			if err := os.Symlink(link, destination); err != nil && !errors.Is(err, os.ErrExist) {
				return err
			}
			return nil
		case info.IsDir():
			if err := os.Mkdir(destination, info.Mode().Perm()); err != nil && !errors.Is(err, os.ErrExist) {
				return err
			}
			// 服务单元以 UMask=0077 运行，os.Mkdir 的权限会被 umask 削掉；
			// 显式 chmod 才能让运行账户继续读得到迁移后的目录。
			if err := os.Chmod(destination, info.Mode().Perm()); err != nil {
				return err
			}
		default:
			source, err := os.Open(path)
			if err != nil {
				return err
			}
			defer source.Close()
			target, err := os.OpenFile(destination, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, info.Mode().Perm())
			if err != nil {
				return err
			}
			if _, err := io.Copy(target, source); err != nil {
				target.Close()
				return err
			}
			if err := target.Close(); err != nil {
				return err
			}
			// 同样绕开 umask，保留源文件的 0644 / 0755 等权限。
			if err := os.Chmod(destination, info.Mode().Perm()); err != nil {
				return err
			}
		}
		// 目录和普通文件统一恢复属主与修改时间；失败不致命（非 root 时本来改不动）。
		if stat, ok := info.Sys().(*syscall.Stat_t); ok {
			_ = syscall.Lchown(destination, int(stat.Uid), int(stat.Gid))
		}
		_ = os.Chtimes(destination, info.ModTime(), info.ModTime())
		return nil
	})
}

func (st *settingsManager) restartUnits(ctx context.Context, units []string) error {
	var firstErr error
	for _, unit := range units {
		if _, err := st.software.systemctl(ctx, "restart", unit); err != nil && firstErr == nil {
			firstErr = fmt.Errorf("重启 %s 失败: %w", unit, err)
		}
	}
	return firstErr
}

// setDataRoot 切换业务数据目录。服务端程序与配置始终留在 /www/seraphim；
// 这里只搬网站、项目、日志、备份、下载以及各软件自己的数据目录。
func (st *settingsManager) setDataRoot(ctx context.Context, target string) error {
	target = filepath.Clean(strings.TrimSpace(target))
	if err := st.validateDataRoot(target); err != nil {
		return err
	}
	old := st.currentDataRoot()
	if old == target {
		return nil
	}
	if info, err := os.Stat(target); err == nil {
		if !info.IsDir() {
			return errors.New("数据目录已存在且不是目录")
		}
		entries, err := os.ReadDir(target)
		if err != nil {
			return err
		}
		if len(entries) > 0 {
			return errors.New("数据目录不是空的，请选一个空目录")
		}
	} else if !os.IsNotExist(err) {
		return err
	} else if err := os.MkdirAll(target, 0755); err != nil {
		return fmt.Errorf("无法创建数据目录: %w", err)
	}

	units, err := st.managedUnits(ctx)
	if err != nil {
		return fmt.Errorf("列出受影响的服务失败: %w", err)
	}
	var stopped []string
	for _, unit := range units {
		if _, err := st.software.systemctl(ctx, "stop", unit); err != nil {
			_ = st.restartUnits(ctx, stopped)
			return fmt.Errorf("停止 %s 失败: %w", unit, err)
		}
		stopped = append(stopped, unit)
	}

	if err := st.copyDataRoot(old, target); err != nil {
		_ = st.restartUnits(ctx, stopped)
		return fmt.Errorf("复制数据失败（服务已恢复运行）: %w", err)
	}
	if err := st.repointDataLinks(old, target); err != nil {
		_ = st.restartUnits(ctx, stopped)
		return err
	}
	if err := st.updateDataRootUnit(old, target); err != nil {
		_ = st.restartUnits(ctx, stopped)
		return err
	}
	st.dataRoot = target

	// 面板自己的 WorkingDirectory 还指着旧位置，等响应发出去再重启。
	go func() {
		time.Sleep(2 * time.Second)
		_, _ = st.software.systemctl(context.WithoutCancel(ctx), "restart", "server-status.service")
	}()
	return st.restartUnits(ctx, stopped)
}

// clearSymlinkDestination 目标路径如果是指向数据盘的链接，先拆掉，
// 否则 copyTree 会顺着链接把内容写回数据盘（等于原地复制）。
func clearSymlinkDestination(dst string) error {
	if info, err := os.Lstat(dst); err == nil && info.Mode()&os.ModeSymlink != 0 {
		return os.Remove(dst)
	}
	return nil
}

func (st *settingsManager) copyDataRoot(old, target string) error {
	returning := filepath.Clean(target) == filepath.Clean(st.root)
	for _, item := range dataDirectoryModes {
		src := filepath.Join(old, item.name)
		dst := filepath.Join(target, item.name)
		if info, err := os.Lstat(src); err == nil {
			if info.Mode()&os.ModeSymlink != 0 {
				if resolved, err := filepath.EvalSymlinks(src); err == nil {
					src = resolved
				}
			}
			if returning {
				// 迁回系统盘：目标路径现在是链接，拆掉再拷，落成真实目录。
				if err := clearSymlinkDestination(dst); err != nil {
					return err
				}
			}
			if err := copyTree(src, dst); err != nil {
				return err
			}
		} else if !os.IsNotExist(err) {
			return err
		}
		if returning {
			// 链接已拆但源端没有数据时也要落成真实目录，keep 住系统盘形态。
			if err := clearSymlinkDestination(dst); err != nil {
				return err
			}
		}
		if err := os.MkdirAll(dst, item.mode); err != nil {
			return err
		}
		if err := os.Chmod(dst, item.mode); err != nil {
			return err
		}
	}
	entries, err := os.ReadDir(filepath.Join(old, "server"))
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		for name := range softwareDataNames {
			src := filepath.Join(old, "server", entry.Name(), name)
			dst := filepath.Join(target, "server", entry.Name(), name)
			if returning {
				// 不管源端有没有数据，迁回系统盘时目标链接都要拆掉，
				// 之后的软件数据才会重新落回系统盘。
				if err := clearSymlinkDestination(dst); err != nil {
					return err
				}
				if err := os.MkdirAll(filepath.Dir(dst), 0755); err != nil {
					return err
				}
			}
			info, err := os.Lstat(src)
			if err != nil || info.Mode()&os.ModeSymlink != 0 {
				continue
			}
			if err := copyTree(src, dst); err != nil {
				return err
			}
		}
	}
	return nil
}

func (st *settingsManager) repointDataLinks(old, target string) error {
	if filepath.Clean(target) == filepath.Clean(st.root) {
		// 迁回系统盘：copyDataRoot 已把内容放回原路径（真实目录）并拆掉链接，
		// 这里不能再建符号链接，否则会指向自己。
		return nil
	}
	stamp := st.timeNow().UTC().Format("20060102-150405")
	for _, item := range dataDirectoryModes {
		dst := filepath.Join(target, item.name)
		if err := os.MkdirAll(dst, item.mode); err != nil {
			return err
		}
		link := filepath.Join(st.root, item.name)
		if info, err := os.Lstat(link); err == nil && info.Mode()&os.ModeSymlink == 0 {
			backup := link + ".backup-" + stamp
			if err := os.Rename(link, backup); err != nil {
				return err
			}
		}
		if err := replaceSymlink(link, dst); err != nil {
			return err
		}
	}
	entries, err := os.ReadDir(filepath.Join(st.root, "server"))
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		for name := range softwareDataNames {
			link := filepath.Join(st.root, "server", entry.Name(), name)
			info, err := os.Lstat(link)
			if err != nil {
				continue
			}
			if info.Mode()&os.ModeSymlink == 0 {
				backup := link + ".backup-" + stamp
				if err := os.Rename(link, backup); err != nil {
					return err
				}
			}
			dst := filepath.Join(target, "server", entry.Name(), name)
			if err := os.MkdirAll(dst, 0755); err != nil {
				return err
			}
			if err := replaceSymlink(link, dst); err != nil {
				return err
			}
		}
	}
	return nil
}

func replaceSymlink(link, target string) error {
	staged := link + ".new-link"
	_ = os.Remove(staged)
	if err := os.Symlink(target, staged); err != nil {
		return err
	}
	if err := os.Rename(staged, link); err != nil {
		_ = os.Remove(staged)
		return err
	}
	return nil
}

func (st *settingsManager) updateDataRootUnit(old, target string) error {
	const unitPath = "/etc/systemd/system/server-status.service"
	data, err := os.ReadFile(unitPath)
	if err != nil {
		return err
	}
	text := string(data)
	oldFlag := "-data-root " + old
	if strings.Contains(text, oldFlag) {
		text = strings.Replace(text, oldFlag, "-data-root "+target, 1)
	} else if index := strings.Index(text, "-data-root "); index >= 0 {
		start := index + len("-data-root ")
		end := start
		for end < len(text) && text[end] != ' ' && text[end] != '\n' {
			end++
		}
		text = text[:start] + target + text[end:]
	} else {
		text = strings.Replace(text, "-files-root /", "-files-root / -data-root "+target, 1)
	}
	if err := os.WriteFile(unitPath, []byte(text), 0644); err != nil {
		return err
	}
	if output, err := exec.Command("systemctl", "daemon-reload").CombinedOutput(); err != nil {
		return fmt.Errorf("systemctl daemon-reload: %w: %s", err, strings.TrimSpace(string(output)))
	}
	return nil
}

func (a *api) settingsHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if !a.authorized(r) {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	set := a.settings
	if set == nil {
		http.Error(w, "settings unavailable", http.StatusServiceUnavailable)
		return
	}
	switch {
	case r.URL.Path == "/v1/settings" && r.Method == http.MethodGet:
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_ = json.NewEncoder(w).Encode(set.document())
	case r.URL.Path == "/v1/settings/data-root" && r.Method == http.MethodPost:
		var input struct {
			Path string `json:"path"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&input); err != nil {
			http.Error(w, "参数无效", http.StatusBadRequest)
			return
		}
		input.Path = filepath.Clean(strings.TrimSpace(input.Path))
		if err := set.setDataRoot(r.Context(), input.Path); err != nil {
			http.Error(w, err.Error(), http.StatusConflict)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	default:
		http.Error(w, "not found", http.StatusNotFound)
	}
}
