package native

import (
	"errors"
	"os"
	"testing"
)

func TestAtomicWrite(t *testing.T) {
	dir := t.TempDir()
	path := dir + "/config"
	if err := WriteFile(path, []byte("old"), 0644, nil); err != nil {
		t.Fatal(err)
	}
	rejected := errors.New("invalid")
	if err := WriteFile(path, []byte("new"), 0600, func(string) error { return rejected }); err != rejected {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(path); err != nil || string(data) != "old" {
		t.Fatal("lost original", err)
	}
	if files, err := os.ReadDir(dir); err != nil || len(files) != 1 || files[0].Name() != "config" {
		t.Fatal("staging file left behind", err)
	}
	if info, err := os.Stat(path); err != nil || info.Mode().Perm() != 0644 {
		t.Fatal("incorrect permissions", err)
	}
}
