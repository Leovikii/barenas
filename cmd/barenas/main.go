package main

import (
	"barenas/internal/api"
	"barenas/internal/config"
	"barenas/web"
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"golang.org/x/sys/unix"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

func chinese() bool {
	for _, key := range []string{"LC_ALL", "LC_MESSAGES", "LANG"} {
		if v := os.Getenv(key); v != "" {
			code, _, _ := strings.Cut(strings.ToLower(v), ".")
			return code == "zh" || strings.HasPrefix(code, "zh_") || strings.HasPrefix(code, "zh-")
		}
	}
	return false
}

func local(zh, en string) string {
	if chinese() {
		return zh
	}
	return en
}

func main() {
	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	defer cancel()
	dir := os.Getenv("BARENAS_STATE")
	if dir == "" {
		dir = "/var/lib/barenas"
	}
	run := os.Getenv("BARENAS_RUN")
	if run == "" {
		run = "/run/barenas"
	}
	socket := filepath.Join(run, "api.sock")
	var err error
	switch {
	case len(os.Args) == 1 || len(os.Args) == 2 && os.Args[1] == "--help":
		fmt.Println(usage)
	case len(os.Args) == 2 && (os.Args[1] == "status" || os.Args[1] == "reset-admin"):
		err = control(ctx, socket, os.Args[1])
	case len(os.Args) == 2 && os.Args[1] == "serve":
		log.SetFlags(0)
		if os.Geteuid() == 0 {
			log.Fatal(local("请使用普通服务账号运行", "Run as an unprivileged service user."))
		}
		var s *api.Server
		if s, err = api.New(dir, web.Assets()); err == nil {
			err = s.Run(ctx, socket)
		}
	case len(os.Args) == 2 && os.Args[1] == "version":
		fmt.Println(config.Version)
	default:
		log.Fatal(usage)
	}
	if err != nil {
		log.Fatal(err)
	}
}

const usage = "barenas [status|reset-admin|serve|version]"

func control(ctx context.Context, socket, command string) error {
	method, path := "GET", "/status"
	if command == "reset-admin" {
		fmt.Fprint(os.Stderr, local("所有设备将退出，需重新创建管理员。输入 RESET 确认：", "All devices will sign out. You must create a new admin. Type RESET to confirm: "))
		if line, e := bufio.NewReader(os.Stdin).ReadString('\n'); e != nil || line != "RESET\n" {
			return errors.New(local("已取消", "Canceled"))
		}
		method, path = "DELETE", "/account"
	}
	client := http.Client{Timeout: 5 * time.Second, Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", socket)
	}}}
	defer client.CloseIdleConnections()
	req, err := http.NewRequestWithContext(ctx, method, "http://localhost"+path, nil)
	if err != nil {
		return err
	}
	if !chinese() {
		req.Header.Set("Accept-Language", "en")
	}
	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf(local("本机控制接口不可用，请检查权限及 systemctl status barenas: %w", "Local API unavailable. Check permissions and systemctl status barenas: %w"), err)
	}
	defer resp.Body.Close()
	var result struct {
		Message, Error, Version, Address string
		Admin                            *bool
	}
	if err = json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return err
	}
	if resp.StatusCode != 200 {
		return errors.New(result.Error)
	}
	if command == "status" {
		if result.Admin == nil || result.Version == "" || result.Address == "" {
			return errors.New(local("无法核对服务状态", "Cannot verify service status."))
		}
		green, yellow, reset := "", "", ""
		_, noColor := os.LookupEnv("NO_COLOR")
		if _, err := unix.IoctlGetTermios(int(os.Stdout.Fd()), unix.TCGETS); err == nil && !noColor {
			green, yellow, reset = "\033[1;32m", "\033[33m", "\033[0m"
		}
		fmt.Println("BareNAS", result.Version)
		fmt.Println(green + local("服务运行中", "Service running") + reset)
		fmt.Println("WebUI", result.Address)
		if *result.Admin {
			fmt.Println(local("管理员已创建", "Admin configured"))
		} else {
			fmt.Println(local("管理员未创建", "Admin not configured"))
			fmt.Println(yellow + local("请在可信局域网内打开 WebUI 创建管理员。", "Open the WebUI on a trusted LAN to create an admin.") + reset)
		}
		return nil
	}
	fmt.Println(result.Message)
	return nil
}
