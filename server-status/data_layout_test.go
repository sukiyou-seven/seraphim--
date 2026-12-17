package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestValidateDataRoot(t *testing.T) {
	for _, tc := range []struct {
		raw  string
		want string
		ok   bool
	}{
		{"", "", true},
		{"/www/seraphim", "", true},
		{"/data/seraphim", "/data/seraphim", true},
		{"data/seraphim", "", false},
		{"/", "", false},
		{"/www/seraphim/web", "", false},
		{"/data/seraphim with space", "", false},
	} {
		got, err := validateDataRoot(tc.raw)
		if (err == nil) != tc.ok || got != tc.want {
			t.Fatalf("validateDataRoot(%q) = %q, %v; want %q, ok=%v", tc.raw, got, err, tc.want, tc.ok)
		}
	}
}

func TestPrepareDataLayoutCreatesAndRestoresLinks(t *testing.T) {
	base := filepath.Join(t.TempDir(), "www", "seraphim")
	dataRoot := filepath.Join(t.TempDir(), "data", "seraphim")
	if err := prepareDataLayout(base, dataRoot); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"web", "projects", "logs", "backup"} {
		link := filepath.Join(base, name)
		target, err := os.Readlink(link)
		if err != nil {
			t.Fatalf("%s is not a symlink: %v", link, err)
		}
		if target != filepath.Join(dataRoot, name) {
			t.Fatalf("%s -> %s, want %s", link, target, filepath.Join(dataRoot, name))
		}
		if info, err := os.Stat(filepath.Join(dataRoot, name)); err != nil || !info.IsDir() {
			t.Fatalf("data directory %s missing: %v", name, err)
		}
	}
	// 幂等：第二次执行不应报错或替换链接。
	if err := prepareDataLayout(base, dataRoot); err != nil {
		t.Fatal(err)
	}
	// 删除一个链接，启动时的 ensure 应该补回来。
	link := filepath.Join(base, "projects")
	if err := os.Remove(link); err != nil {
		t.Fatal(err)
	}
	ensureDataLayout(base, dataRoot)
	if _, err := os.Readlink(link); err != nil {
		t.Fatalf("ensureDataLayout did not restore %s: %v", link, err)
	}
}

func TestIsManagedDataPath(t *testing.T) {
	for _, path := range []string{
		"www/seraphim",
		"www/seraphim/web",
		"www/seraphim/projects",
		"www/seraphim/server/mysql/data",
		"www/seraphim/server/redis/var",
	} {
		if !isManagedDataPath(path) {
			t.Fatalf("%s should be managed", path)
		}
	}
	for _, path := range []string{
		"www/other",
		"www/seraphim/server/mysql/bin",
		"www/seraphim/server/sera",
	} {
		if isManagedDataPath(path) {
			t.Fatalf("%s should not be managed", path)
		}
	}
}
