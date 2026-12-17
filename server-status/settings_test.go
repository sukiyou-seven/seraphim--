package main

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"
)

type systemctlStub struct {
	mu       sync.Mutex
	calls    []string
	failStop string
	failList bool
}

func (s *systemctlStub) run(_ context.Context, args ...string) ([]byte, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.calls = append(s.calls, strings.Join(args, " "))
	if args[0] == "list-units" {
		if s.failList {
			return nil, errors.New("systemd unavailable")
		}
		return []byte("sera-nginx.service   loaded active running   nginx\n" +
			"sera-php-8.4.service loaded active running   php-fpm\n" +
			"sera-project-demo.service loaded activating auto-restart demo\n" +
			"server-status.service loaded active running   panel\n"), nil
	}
	if args[0] == "stop" && s.failStop != "" && strings.HasSuffix(args[1], s.failStop) {
		return nil, errors.New("stop refused")
	}
	return nil, nil
}

func (s *systemctlStub) recorded() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.calls...)
}

func newTestSettingsManager(t *testing.T, root string) (*settingsManager, *systemctlStub) {
	t.Helper()
	software := newSoftwareManager(root)
	stub := &systemctlStub{}
	software.systemctl = stub.run
	st := newSettingsManager(root, software)
	st.timeNow = func() time.Time { return time.Unix(0, 0).UTC() }
	return st, stub
}

func TestSettingsDocumentListsDisksAndDevices(t *testing.T) {
	root := filepath.Join(t.TempDir(), "seraphim")
	if err := os.MkdirAll(root, 0755); err != nil {
		t.Fatal(err)
	}
	st, _ := newTestSettingsManager(t, root)
	st.mountsText = func() (string, error) {
		return strings.Join([]string{
			"/dev/sda2 / ext4 rw 0 0",
			"/dev/sdb1 /data ext4 rw 0 0",
			"/dev/sdb1 /data/bind ext4 rw 0 0", // bind mount：同一块盘，去重
			"/dev/sdc1 /mnt/d 9p rw 0 0",
			"tmpfs /tmp tmpfs rw 0 0",
			"/dev/zram0 /var/compressed btrfs rw 0 0",
		}, "\n"), nil
	}
	call := 0
	st.statfs = func(path string, stats *syscall.Statfs_t) error {
		call++
		stats.Bsize = 4096
		stats.Blocks, stats.Bfree, stats.Bavail = 1000, 400, 400
		return nil
	}
	st.deviceIdentity = func(path string) (uint64, bool) {
		switch {
		case strings.HasPrefix(path, "/data"):
			return 7, true // sdb1 及其 bind mount 是同一个文件系统
		case strings.HasPrefix(path, "/mnt/d"):
			return 8, true
		default:
			return 1, true
		}
	}
	st.partitions = func() (string, error) {
		return strings.Join([]string{
			"major minor  #blocks name",
			"",
			"   8        0  976762584 sda",
			"   8        1  976762584 sda2",
			"   8       16  976762584 sdb",
			"   8       17  488386583 sdb1",
			"   7        0      34000 loop0",
			" 252       16  104857600 zram0",
		}, "\n"), nil
	}

	doc := st.document()
	if doc.Root != root || doc.Symlink {
		t.Fatalf("root: %+v", doc)
	}
	if len(doc.Disks) != 3 {
		t.Fatalf("want 3 filesystems (/, /data, /mnt/d), got %+v", doc.Disks)
	}
	if doc.Disks[0].Mountpoint != "/" || doc.Disks[1].Mountpoint != "/data" {
		t.Fatalf("order/dedupe wrong: %+v", doc.Disks)
	}
	if doc.Disks[1].Device != "/dev/sdb1" || doc.Disks[1].UsedBytes != (1000-400)*4096 {
		t.Fatalf("usage wrong: %+v", doc.Disks[1])
	}
	var sdb *blockDevice
	for index := range doc.Devices {
		if doc.Devices[index].Name == "sdb1" {
			sdb = &doc.Devices[index]
		}
	}
	if sdb == nil || !sdb.Mounted || sdb.Mountpoint != "/data" {
		t.Fatalf("sdb1 not marked mounted: %+v", doc.Devices)
	}
	for _, device := range doc.Devices {
		if device.Name == "loop0" {
			t.Fatal("loop devices must be filtered out")
		}
	}
	// sdb 整盘没挂载点，要原样列出（挂载的是分区 sdb1）。
	for _, device := range doc.Devices {
		if device.Name == "sdb" && device.Mounted {
			t.Fatal("whole disk sdb should not claim a mountpoint")
		}
	}
}

func TestSettingsHandlerRoutes(t *testing.T) {
	base := t.TempDir()
	root := filepath.Join(base, "seraphim")
	if err := os.MkdirAll(root, 0755); err != nil {
		t.Fatal(err)
	}
	st, _ := newTestSettingsManager(t, root)
	a := &api{token: "secret", settings: st}
	request := func(method, path, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Header.Set("Authorization", "Bearer secret")
		w := httptest.NewRecorder()
		a.settingsHandler(w, r)
		return w
	}
	response := request("GET", "/v1/settings", "")
	if response.Code != 200 || !strings.Contains(response.Body.String(), `"root"`) {
		t.Fatalf("document: %d %s", response.Code, response.Body.String())
	}
	if got := request("POST", "/v1/settings/data-root", `{"path":"relative"}`).Code; got != 409 {
		t.Fatalf("bad target: %d", got)
	}
	if got := request("POST", "/v1/settings/data-root", `not json`).Code; got != 400 {
		t.Fatalf("bad body: %d", got)
	}
	r := httptest.NewRequest(http.MethodGet, "/v1/settings", nil)
	w := httptest.NewRecorder()
	a.settingsHandler(w, r)
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized: %d", w.Code)
	}
}

func TestBlockDevicesResolveSymlinkedMounts(t *testing.T) {
	st, _ := newTestSettingsManager(t, t.TempDir())
	st.mountsText = func() (string, error) {
		return "/dev/mapper/vg-data /data ext4 rw 0 0\n", nil
	}
	st.evalSymlinks = func(path string) (string, error) {
		if path == "/dev/mapper/vg-data" {
			return "/dev/dm-0", nil
		}
		return path, nil
	}
	devices := st.devices("major minor  #blocks name\n\n 252        0  104857600 dm-0\n", nil)
	if len(devices) != 1 || !devices[0].Mounted || devices[0].Mountpoint != "/data" {
		t.Fatalf("mapper mount should mark dm-0 as mounted: %+v", devices)
	}
}

func TestCopyTreePreservesPermissionsUnderStrictUmask(t *testing.T) {
	src := t.TempDir()
	if err := os.MkdirAll(filepath.Join(src, "web"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "web", "index.html"), []byte("ok"), 0644); err != nil {
		t.Fatal(err)
	}
	dst := t.TempDir()
	// 服务单元以 UMask=0077 运行；copyTree 必须显式 chmod 才能保留 0755/0644。
	old := syscall.Umask(0o077)
	t.Cleanup(func() { syscall.Umask(old) })
	if err := copyTree(src, filepath.Join(dst, "copy")); err != nil {
		t.Fatal(err)
	}
	dirInfo, err := os.Stat(filepath.Join(dst, "copy", "web"))
	if err != nil {
		t.Fatal(err)
	}
	if dirInfo.Mode().Perm() != 0755 {
		t.Fatalf("directory mode = %o, want 755", dirInfo.Mode().Perm())
	}
	fileInfo, err := os.Stat(filepath.Join(dst, "copy", "web", "index.html"))
	if err != nil {
		t.Fatal(err)
	}
	if fileInfo.Mode().Perm() != 0644 {
		t.Fatalf("file mode = %o, want 644", fileInfo.Mode().Perm())
	}
}

// 迁回系统盘：内容落成真实目录、符号链接全部拆掉，之后新数据留在系统盘。
func TestCopyDataRootBackToSystemDisk(t *testing.T) {
	root := filepath.Join(t.TempDir(), "seraphim")
	disk := filepath.Join(t.TempDir(), "disk")
	if err := os.MkdirAll(root, 0755); err != nil {
		t.Fatal(err)
	}
	st, _ := newTestSettingsManager(t, root)

	// 模拟已迁移的布局：内容在数据盘，/www/seraphim 下全是链接。
	for _, item := range []struct{ dir, file string }{
		{"web/nginx/demo", "index.html"},
		{"server/redis/data", "dump.rdb"},
	} {
		target := filepath.Join(disk, filepath.FromSlash(item.dir))
		if err := os.MkdirAll(target, 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(target, item.file), []byte("data"), 0644); err != nil {
			t.Fatal(err)
		}
	}
	link := filepath.Join(root, "web")
	if err := os.Symlink(filepath.Join(disk, "web"), link); err != nil {
		t.Fatal(err)
	}
	kvLink := filepath.Join(root, "server", "redis", "data")
	if err := os.MkdirAll(filepath.Dir(kvLink), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(disk, "server", "redis", "data"), kvLink); err != nil {
		t.Fatal(err)
	}

	// 迁回系统盘。
	if err := st.copyDataRoot(disk, root); err != nil {
		t.Fatal(err)
	}
	if err := st.repointDataLinks(disk, root); err != nil {
		t.Fatal(err)
	}

	for _, path := range []string{
		filepath.Join(root, "web", "nginx", "demo", "index.html"),
		filepath.Join(root, "server", "redis", "data", "dump.rdb"),
	} {
		info, err := os.Lstat(path)
		if err != nil {
			t.Fatalf("%s 应该已拷回系统盘: %v", path, err)
		}
		if info.Mode()&os.ModeSymlink != 0 {
			t.Fatalf("%s 不应该是链接", path)
		}
	}
	// 连带确认：logs 这类源端没有数据的目录也要落成真实目录。
	logsInfo, err := os.Lstat(filepath.Join(root, "logs"))
	if err != nil || logsInfo.Mode()&os.ModeSymlink != 0 {
		t.Fatalf("logs 应该是系统盘上的真实目录: %v", err)
	}
	// 数据盘内容原样保留，迁错了还能手工救回来。
	if _, err := os.Stat(filepath.Join(disk, "web", "nginx", "demo", "index.html")); err != nil {
		t.Fatalf("数据盘内容不应被删除: %v", err)
	}
}
