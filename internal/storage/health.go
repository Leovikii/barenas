package storage

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"regexp"
	"time"
)

type Check struct {
	Name   string
	WWN    string
	Action string
}

type Health struct {
	State         string    `json:"state"`
	Temp          *int      `json:"temp"`
	Hours         *uint64   `json:"hours"`
	Reallocated   *uint64   `json:"reallocated"`
	Pending       *uint64   `json:"pending"`
	Uncorrectable *uint64   `json:"uncorrectable"`
	Starts        *uint64   `json:"starts"`
	Loads         *uint64   `json:"loads"`
	Wear          *int      `json:"wear"`
	MediaErrors   *uint64   `json:"mediaErrors"`
	Tests         []string  `json:"tests"`
	At            time.Time `json:"at"`
}

var sata = regexp.MustCompile(`^sd[a-z]+$`)
var nvme = regexp.MustCompile(`^nvme[0-9]+n[0-9]+$`)

func smartArgs(d Device, c Check) []string {
	if d.Type != "disk" || d.Name != c.Name || d.WWN == "" || d.WWN != c.WWN {
		return nil
	}
	args := []string{"-j"}
	switch {
	case d.Transport == "sata" && sata.MatchString(d.Name):
		args = append(args, "-d", "sat")
		if c.Action == "read" {
			args = append(args, "-n", "standby,3,5")
		}
	case d.Transport == "nvme" && nvme.MatchString(d.Name):
		args = append(args, "-d", "nvme")
	default:
		return nil
	}
	switch c.Action {
	case "read":
		args = append(args, "-a", "-l", "selftest")
	case "short", "long":
		args = append(args, "-t", c.Action)
	default:
		return nil
	}
	return append(args, "/dev/"+d.Name)
}

func Inspect(ctx context.Context, c Check) Health {
	devices, err := Devices(ctx)
	if err != nil {
		return Health{State: "设备不可用"}
	}
	for _, d := range devices {
		args := smartArgs(d, c)
		if args == nil {
			continue
		}
		out, err := exec.CommandContext(ctx, "/usr/sbin/smartctl", args...).Output()
		if errors.Is(err, exec.ErrNotFound) || errors.Is(err, os.ErrNotExist) {
			return Health{State: "未安装 smartmontools"}
		}
		if c.Action != "read" {
			if err != nil {
				return Health{State: "未能启动自检"}
			}
			return Health{State: "自检已启动"}
		}
		return parseHealth(out)
	}
	return Health{State: "设备不支持或已变化"}
}

func parseHealth(data []byte) Health {
	type test struct{ Status struct{ String string } }
	var v struct {
		Smartctl struct {
			Exit int `json:"exit_status"`
		}
		Status      struct{ Passed *bool } `json:"smart_status"`
		Temperature struct{ Current *int }
		Power       struct{ Hours *uint64 } `json:"power_on_time"`
		ATA         struct {
			Table []struct {
				ID  int
				Raw struct{ Value *uint64 }
			}
		} `json:"ata_smart_attributes"`
		NVMe struct {
			Wear   *int    `json:"percentage_used"`
			Errors *uint64 `json:"media_errors"`
		} `json:"nvme_smart_health_information_log"`
		Log   struct{ Standard struct{ Table []test } } `json:"ata_smart_self_test_log"`
		NVLog struct {
			Table []struct {
				Result struct{ String string } `json:"self_test_result"`
			}
		} `json:"nvme_self_test_log"`
	}
	h := Health{State: "无法读取"}
	if json.Unmarshal(data, &v) != nil {
		return h
	}
	switch v.Smartctl.Exit {
	case 3:
		return Health{State: "休眠"}
	case 5:
		return Health{State: "电源状态未知"}
	}
	if v.Status.Passed == nil {
		return h
	}
	h.State = "正常"
	if !*v.Status.Passed || v.Smartctl.Exit&0xf8 != 0 {
		h.State = "告警"
	}
	h.Temp, h.Hours, h.Wear, h.MediaErrors = v.Temperature.Current, v.Power.Hours, v.NVMe.Wear, v.NVMe.Errors
	for _, a := range v.ATA.Table {
		switch a.ID {
		case 4:
			h.Starts = a.Raw.Value
		case 5:
			h.Reallocated = a.Raw.Value
		case 197:
			h.Pending = a.Raw.Value
		case 198:
			h.Uncorrectable = a.Raw.Value
		case 193:
			h.Loads = a.Raw.Value
		}
	}
	for _, t := range v.Log.Standard.Table {
		h.Tests = append(h.Tests, t.Status.String)
	}
	for _, t := range v.NVLog.Table {
		h.Tests = append(h.Tests, t.Result.String)
	}
	h.At = time.Now()
	return h
}
