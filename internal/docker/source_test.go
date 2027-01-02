package docker

import (
	"os"
	"testing"
)

func TestSource(t *testing.T) {
	dir := t.TempDir()
	file := dir + "/keyrings/barenas-docker.asc"
	if prepareSource(dir, "https://download.docker.com/linux/ubuntu noble") == nil {
		t.Fatal("missing sources dir")
	}
	if _, e := os.Stat(file); !os.IsNotExist(e) {
		t.Fatal("orphan key")
	}
	if os.Mkdir(dir+"/sources.list.d", 0755) != nil || prepareSource(dir, "https://download.docker.com/linux/ubuntu noble") != nil || prepareSource(dir, "https://download.docker.com/linux/ubuntu noble") != nil {
		t.Fatal("cannot prepare")
	}
	if b, e := os.ReadFile(file); e != nil || string(b) != string(key) {
		t.Fatal("bad key")
	}
	if os.WriteFile(file, []byte("external"), 0644) != nil || prepareSource(dir, "https://download.docker.com/linux/ubuntu noble") == nil {
		t.Fatal("overwrote external key")
	}
}
