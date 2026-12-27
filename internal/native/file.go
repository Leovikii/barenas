package native

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"time"
)

func Command(ctx context.Context, bin string, args ...string) bool {
	return exec.CommandContext(ctx, bin, args...).Run() == nil
}
func Systemctl(ctx context.Context, args ...string) bool {
	return Command(ctx, "/usr/bin/systemctl", args...)
}
func Rollback() (context.Context, context.CancelFunc) {
	return context.WithTimeout(context.Background(), 30*time.Second)
}

func WriteFile(path string, data []byte, mode os.FileMode, check func(string) error) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".barenas-")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(data); err == nil {
		err = f.Chmod(mode)
	}
	if err == nil && check != nil {
		err = check(f.Name())
	}
	if err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}
