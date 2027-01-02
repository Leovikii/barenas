package native

import (
	"bytes"
	"crypto/sha256"
	"fmt"
	"io"
	"maps"
	"os"
	"slices"
	"syscall"
)

// Missing files are nil. An existing empty file must invalidate the revision.
type PolicyFiles map[string][]byte

func ReadPolicy(paths ...string) (PolicyFiles, error) {
	files := PolicyFiles{}
	for _, path := range paths {
		f, err := os.OpenFile(path, os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
		if os.IsNotExist(err) {
			files[path] = nil
			continue
		}
		if err != nil {
			return nil, err
		}
		st, err := f.Stat()
		if err != nil || !st.Mode().IsRegular() || int(st.Sys().(*syscall.Stat_t).Uid) != os.Geteuid() || st.Mode().Perm()&0022 != 0 {
			f.Close()
			return nil, os.ErrPermission
		}
		data, err := io.ReadAll(io.LimitReader(f, 65537))
		f.Close()
		if err != nil || len(data) > 65536 {
			return nil, os.ErrInvalid
		}
		files[path] = data
	}
	return files, nil
}

func (files PolicyFiles) Revision() string {
	h := sha256.New()
	for _, path := range slices.Sorted(maps.Keys(files)) {
		data := files[path]
		fmt.Fprintf(h, "%q:%t:%d:", path, data != nil, len(data))
		h.Write(data)
	}
	return fmt.Sprintf("%x", h.Sum(nil))
}

func (files PolicyFiles) Apply(next PolicyFiles) (PolicyFiles, error) {
	written := PolicyFiles{}
	for path, data := range next {
		if err := files.Replace(path, data); err != nil {
			return written, err
		}
		written[path] = data
	}
	return written, nil
}

func (written PolicyFiles) Restore(old PolicyFiles) error {
	var failed error
	for path := range written {
		if err := written.Replace(path, old[path]); err != nil {
			failed = err
		}
	}
	return failed
}

// Check again at replacement time, including when undoing a failed apply.
func (files PolicyFiles) Replace(path string, data []byte) error {
	check := func(string) error {
		current, err := ReadPolicy(path)
		old, ok := files[path]
		if err != nil || !ok || (old == nil) != (current[path] == nil) || !bytes.Equal(old, current[path]) {
			return os.ErrInvalid
		}
		return nil
	}
	if data == nil {
		if err := check(""); err != nil {
			return err
		}
		return os.Remove(path)
	}
	mode := os.FileMode(0644)
	if files[path] != nil {
		st, err := os.Lstat(path)
		if err != nil || !st.Mode().IsRegular() {
			return os.ErrInvalid
		}
		mode &= st.Mode().Perm()
	}
	return WriteFile(path, data, mode, check)
}
