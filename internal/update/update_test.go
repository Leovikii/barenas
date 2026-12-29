package update

import (
	"context"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestChannels(t *testing.T) {
	order := []string{"0.1.0-dev.36", "0.1.0-alpha.1", "0.1.0-alpha.2", "0.1.0-alpha.10", "0.1.0-beta.1", "0.1.0-rc.1", "0.1.0", "0.2.0", "0.10.0", "1.0.0"}
	for i, a := range order {
		for j, b := range order {
			if newer(a, b) != (i > j) {
				t.Fatal(a, b)
			}
		}
	}
	for _, v := range []string{"v1.0.0", "1.0.0-dev.1", "01.0.0", "1.0.0-alpha.01", "2.0.0/..", "0.1.0-alpha.1", "0.0.1"} {
		if Valid(v) {
			t.Fatal(v)
		}
	}
	var list []Release
	for _, tag := range []string{"0.1.0", "0.2.0-alpha.10", "0.2.0-alpha.2", "1.0.0", "2.0.0", "3.0.0"} {
		r := Release{Tag: tag, Prerelease: len(tag) > 5, Draft: tag == "1.0.0"}
		r.Assets = []struct{ Name string }{{"barenas_" + tag + "_amd64.deb"}, {"SHA256SUMS"}}
		if tag == "2.0.0" {
			r.Assets = r.Assets[:1]
		}
		if tag == "3.0.0" {
			r.Assets[0].Name = filename(tag, "arm64")
		}
		list = append(list, r)
	}
	if Best(list, "amd64", true).Version != "0.2.0-alpha.10" || Best(list, "amd64", false).Version != "0.1.0" {
		t.Fatal(list)
	}
}
func TestDownloadBoundary(t *testing.T) {
	for _, s := range []string{"http://github.com", "https://github.com.example.org", "https://github.com@evil.org", "https://evil@github.com", "https://github.com:8443", "file:///tmp/a"} {
		u, err := url.Parse(s)
		if err != nil || trusted(u) {
			t.Fatal(s)
		}
	}
	if !checksum("abc  foo.deb", "foo.deb", "abc") || checksum("def  foo.deb", "foo.deb", "abc") || checksum("abc  bar.deb", "foo.deb", "abc") || checksum("abc  foo.deb\nabc  foo.deb", "foo.deb", "abc") {
		t.Fatal("checksum")
	}
}
func TestRejectPackage(t *testing.T) {
	d := t.TempDir()
	if err := os.Mkdir(filepath.Join(d, "DEBIAN"), 0755); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "wrong.deb")
	if err := os.WriteFile(filepath.Join(d, "DEBIAN/control"), []byte("Package: wrong\nArchitecture: amd64\nVersion: 2.0.0\nMaintainer: Test <test@example.org>\nDescription: sample\n"), 0644); err != nil {
		t.Fatal(err)
	}
	if out, e := exec.Command("dpkg-deb", "--build", d, path).CombinedOutput(); e != nil {
		t.Fatal(e, string(out))
	}
	if verify(context.Background(), path, "2.0.0", "amd64") {
		t.Fatal("wrong package")
	}
}
