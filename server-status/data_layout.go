package main

import (
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
)

// 服务端程序与配置始终在 /www/seraphim；数据目录可以指向另一块磁盘。
// 为了让现有的固定路径（安装脚本、systemd 单元、项目/站点代码）继续工作，
// 数据目录通过符号链接接回 /www/seraphim 下，实际内容写在数据盘。
const installRoot = "/www/seraphim"

var dataDirectoryModes = []struct {
	name string
	mode os.FileMode
}{
	{"web", 0755},
	{"sites", 0755},
	{"projects", 0755},
	{"download", 0755},
	{"backup", 0700},
	{"logs", 0750},
	{"tmp", 0700},
}

var managedDataNames = map[string]bool{
	// /www/seraphim/<name>
	"web": true, "sites": true, "projects": true, "download": true,
	"backup": true, "logs": true, "tmp": true,
	// /www/seraphim/server/<id>/<name>（软件自己的数据）
	"data": true, "var": true, "db": true, "storage": true,
}

// validateDataRoot 校验安装参数；空字符串表示沿用 /www/seraphim（系统盘）。
func validateDataRoot(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", nil
	}
	cleaned := filepath.Clean(raw)
	if !filepath.IsAbs(cleaned) || cleaned == "/" {
		return "", errors.New("数据目录必须是绝对路径，且不能是 /")
	}
	if strings.ContainsAny(cleaned, " \t\r\n'\"") {
		return "", errors.New("数据目录不能包含空格或引号")
	}
	if cleaned == installRoot {
		return "", nil
	}
	if strings.HasPrefix(cleaned, installRoot+"/") {
		return "", fmt.Errorf("数据目录不能放在服务端程序目录 %s 内", installRoot)
	}
	return cleaned, nil
}

// prepareDataLayout 在首次安装时创建数据盘目录，并在程序目录下建立符号链接。
// 已存在的真实目录不会被替换，避免误伤升级前的数据。
func prepareDataLayout(base, dataRoot string) error {
	if dataRoot == "" || filepath.Clean(dataRoot) == filepath.Clean(base) {
		return nil
	}
	if err := os.MkdirAll(base, 0755); err != nil {
		return err
	}
	for _, item := range dataDirectoryModes {
		target := filepath.Join(dataRoot, item.name)
		if err := os.MkdirAll(target, item.mode); err != nil {
			return fmt.Errorf("创建数据目录 %s 失败: %w", target, err)
		}
		// MkdirAll 受进程 umask 影响，显式 chmod 保留预期权限。
		if err := os.Chmod(target, item.mode); err != nil {
			return err
		}
		link := filepath.Join(base, item.name)
		if info, err := os.Lstat(link); err == nil {
			if info.Mode()&os.ModeSymlink != 0 {
				continue
			}
			return fmt.Errorf("%s 已存在且不是符号链接，无法把数据目录切换到数据盘", link)
		} else if !os.IsNotExist(err) {
			return err
		}
		if err := os.Symlink(target, link); err != nil {
			return fmt.Errorf("创建数据目录链接 %s 失败: %w", link, err)
		}
	}
	return nil
}

// ensureDataLayout 是启动时的幂等版本：链接丢了就补上，真实目录不覆盖。
func ensureDataLayout(base, dataRoot string) {
	if dataRoot == "" || filepath.Clean(dataRoot) == filepath.Clean(base) {
		return
	}
	for _, item := range dataDirectoryModes {
		target := filepath.Join(dataRoot, item.name)
		if err := os.MkdirAll(target, item.mode); err != nil {
			log.Printf("ensure data directory %s: %v", target, err)
			continue
		}
		_ = os.Chmod(target, item.mode)
		link := filepath.Join(base, item.name)
		if info, err := os.Lstat(link); err == nil {
			if info.Mode()&os.ModeSymlink == 0 {
				log.Printf("%s is a real directory; leaving it as is", link)
			}
			continue
		}
		if err := os.Symlink(target, link); err != nil {
			log.Printf("create data link %s: %v", link, err)
		}
	}
}

// isManagedDataPath 判断文件管理里遇到的符号链接是不是面板自己的数据目录。
// 迁移/数据盘切换会产生这些链接；其他符号链接仍然拒绝穿越。
func isManagedDataPath(current string) bool {
	if current == "www/seraphim" {
		return true
	}
	parts := strings.Split(current, "/")
	if len(parts) == 3 && parts[0] == "www" && parts[1] == "seraphim" {
		return managedDataNames[parts[2]]
	}
	if len(parts) == 5 && parts[0] == "www" && parts[1] == "seraphim" && parts[2] == "server" {
		return managedDataNames[parts[4]]
	}
	return false
}
