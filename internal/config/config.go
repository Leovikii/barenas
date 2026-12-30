package config

import (
	"barenas/internal/native"
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"os"
)

const Version = "0.1.0-alpha.3"

func ValidPassword(p string) bool {
	for i := 0; i < len(p); i++ {
		if p[i] < '!' || p[i] > '~' {
			return false
		}
	}
	return len(p) >= 8
}

func Decode(r io.Reader, v any) error {
	d := json.NewDecoder(r)
	d.DisallowUnknownFields()
	if err := d.Decode(v); err != nil {
		return err
	}
	if d.Decode(new(any)) != io.EOF {
		return errors.New("多余的 JSON 内容")
	}
	return nil
}

func Read(path string, v any) error {
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	return Decode(bytes.NewReader(data), v)
}

func Write(path string, v any) error {
	data, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return native.WriteFile(path, append(data, '\n'), 0600, nil)
}
