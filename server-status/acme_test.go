package main

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func acmeTestHasArg(args []string, want string) bool {
	for _, arg := range args {
		if arg == want {
			return true
		}
	}
	return false
}

func acmeTestArgValue(args []string, flag string) string {
	for i := 0; i+1 < len(args); i++ {
		if args[i] == flag {
			return args[i+1]
		}
	}
	return ""
}

func TestACMEIssuerUsesWebrootAndInstallsCertificate(t *testing.T) {
	dir := t.TempDir()
	script := filepath.Join(dir, "acme.sh")
	if err := os.WriteFile(script, []byte("#!/bin/sh\n"), 0755); err != nil {
		t.Fatal(err)
	}
	home := t.TempDir()
	webroot := t.TempDir()
	certPath, keyPath := writeTestCertificate(t, t.TempDir(), "example.com")
	certificate, err := os.ReadFile(certPath)
	if err != nil {
		t.Fatal(err)
	}
	privateKey, err := os.ReadFile(keyPath)
	if err != nil {
		t.Fatal(err)
	}

	var issueArgs []string
	var installArgs []string
	issuer := &acmeIssuer{
		script: script,
		home:   home,
		run: func(_ context.Context, name string, args ...string) ([]byte, error) {
			if name != script {
				t.Fatalf("acme script: %s", name)
			}
			switch {
			case acmeTestHasArg(args, "--issue"):
				issueArgs = append([]string(nil), args...)
			case acmeTestHasArg(args, "--install-cert"):
				installArgs = append([]string(nil), args...)
				if err := os.WriteFile(acmeTestArgValue(args, "--key-file"), privateKey, 0600); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(acmeTestArgValue(args, "--fullchain-file"), certificate, 0644); err != nil {
					t.Fatal(err)
				}
			default:
				t.Fatalf("unexpected acme args: %v", args)
			}
			return []byte("ok"), nil
		},
	}

	gotCertificate, gotKey, err := issuer.Issue(
		context.Background(),
		[]string{"example.com", "www.example.com"},
		webroot,
		"ops@example.com",
		false,
	)
	if err != nil {
		t.Fatal(err)
	}
	if gotCertificate != string(certificate) || gotKey != string(privateKey) {
		t.Fatal("certificate or key mismatch")
	}
	for _, wanted := range []string{
		"--issue", "--webroot", webroot, "--home", home,
		"--accountemail", "ops@example.com", "--keylength", "ec-256",
		"-d", "example.com", "-d", "www.example.com",
	} {
		if !acmeTestHasArg(issueArgs, wanted) {
			t.Fatalf("issue args missing %q: %v", wanted, issueArgs)
		}
	}
	if !acmeTestHasArg(installArgs, "--ecc") {
		t.Fatalf("install args missing --ecc: %v", installArgs)
	}
	if acmeTestArgValue(installArgs, "--fullchain-file") == "" ||
		acmeTestArgValue(installArgs, "--key-file") == "" {
		t.Fatalf("install args missing output paths: %v", installArgs)
	}
}
