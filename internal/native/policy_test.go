package native

import (
	"os"
	"path/filepath"
	"testing"
)

func TestPolicyRevisionAndRestore(t *testing.T) {
	dir := t.TempDir()
	a, b := filepath.Join(dir, "service"), filepath.Join(dir, "timer")
	read := func() PolicyFiles {
		files, err := ReadPolicy(a, b)
		if err != nil {
			t.Fatal(err)
		}
		return files
	}
	write := func(path, text string) {
		if err := os.WriteFile(path, []byte(text), 0600); err != nil {
			t.Fatal(err)
		}
	}
	missing := read()
	write(a, "")
	empty := read()
	if missing.Revision() == empty.Revision() || missing.Replace(a, []byte("new")) == nil {
		t.Fatal("missed external creation")
	}
	write(a, "custom")
	old := read()
	if old.Revision() == empty.Revision() || empty.Replace(a, []byte("new")) == nil {
		t.Fatal("missed external edit")
	}
	next := PolicyFiles{a: []byte("new"), b: []byte("new")}
	written, err := old.Apply(next)
	if err != nil || read().Revision() != next.Revision() {
		t.Fatal(err)
	}
	if st, err := os.Stat(a); err != nil || st.Mode().Perm() != 0600 {
		t.Fatal("permissions widened")
	}
	write(a, "later")
	if written.Restore(old) == nil || string(read()[a]) != "later" || read()[b] != nil {
		t.Fatal("rollback overwrote external edit or failed to remove created file")
	}
	if err := os.Symlink(a, b); err != nil {
		t.Fatal(err)
	}
	if _, err := ReadPolicy(b); err == nil || old.Replace(b, []byte("unsafe")) == nil {
		t.Fatal("accepted link")
	}
	if _, err := ReadPolicy(dir); err == nil {
		t.Fatal("accepted directory")
	}
}
