package monitor

import (
	"barenas/internal/config"
	"barenas/internal/native"
	"bufio"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

type Memory struct {
	Used  uint64 `json:"usedBytes"`
	Total uint64 `json:"totalBytes"`
}
type Network struct {
	RX uint64 `json:"rxBytesPerSecond"`
	TX uint64 `json:"txBytesPerSecond"`
}
type Root struct {
	Used      uint64 `json:"usedBytes"`
	Available uint64 `json:"availableBytes"`
}
type Snapshot struct {
	At      time.Time `json:"sampledAt"`
	Host    string    `json:"hostname"`
	OS      string    `json:"os"`
	Version string    `json:"version"`
	Uptime  uint64    `json:"uptimeSeconds"`
	CPU     *float64  `json:"cpuPercent"`
	Temp    *float64  `json:"cpuTempC"`
	Memory  *Memory   `json:"memory"`

	Network *Network `json:"network"`

	Root *Root `json:"root"`

	Unavailable map[string]string `json:"unavailable"`
}

type Sampler struct {
	osName      string
	sensors     []string
	at          time.Time
	total, idle uint64
	net         map[string][2]uint64
}

func read(path string) string {
	b, _ := os.ReadFile(path)
	return strings.TrimSpace(string(b))
}
func NewSampler() Sampler {
	s := Sampler{osName: native.OS().Name}
	paths, _ := filepath.Glob("/sys/class/hwmon/hwmon*/name")
	for _, p := range paths {
		switch read(p) {
		case "coretemp", "k10temp", "cpu_thermal", "zenpower":
			inputs, _ := filepath.Glob(filepath.Dir(p) + "/temp*_input")
			s.sensors = append(s.sensors, inputs...)
		}
	}
	return s
}
func (s *Sampler) temperature() *float64 {
	var hottest *float64
	for _, file := range s.sensors {
		if v, e := strconv.ParseFloat(read(file), 64); e == nil && v >= -40000 && v <= 150000 {
			c := v / 1000
			if hottest == nil || c > *hottest {
				hottest = &c
			}
		}
	}
	return hottest
}
func (s *Sampler) cpu(stat string) *float64 {
	line, _, _ := strings.Cut(stat, "\n")
	fields := strings.Fields(line)
	if len(fields) < 9 || fields[0] != "cpu" {
		s.total = 0
		return nil
	}
	var total, idle uint64
	for i, f := range fields[1:9] {
		v, e := strconv.ParseUint(f, 10, 64)
		if e != nil {
			s.total = 0
			return nil
		}
		total += v
		if i == 3 || i == 4 {
			idle += v
		}
	}
	t, i := s.total, s.idle
	s.total, s.idle = total, idle
	if t == 0 || total <= t || idle < i || idle-i > total-t {
		return nil
	}
	percent := 100 * (1 - float64(idle-i)/float64(total-t))
	return &percent
}
func (s *Sampler) Sample() Snapshot {
	now := time.Now()
	if now.Sub(s.at) > 4*time.Second {
		s.total = 0
		s.net = nil
	}
	x := Snapshot{At: now.UTC(), Version: config.Version, Unavailable: map[string]string{}}
	x.Host, _ = os.Hostname()
	x.OS = s.osName
	var uptime float64
	if _, err := fmt.Sscan(read("/proc/uptime"), &uptime); err == nil {
		x.Uptime = uint64(uptime)
	} else {
		x.Unavailable["uptimeSeconds"] = "读取失败"
	}
	x.CPU = s.cpu(read("/proc/stat"))
	if x.CPU == nil {
		x.Unavailable["cpuPercent"] = "等待有效采样"
	}
	x.Temp = s.temperature()
	if x.Temp == nil {
		x.Unavailable["cpuTempC"] = "无可用传感器"
	}
	var total, available uint64
	var found bool
	scan := bufio.NewScanner(strings.NewReader(read("/proc/meminfo")))
	for scan.Scan() {
		var k string
		var v uint64
		if _, e := fmt.Sscan(scan.Text(), &k, &v); e != nil {
			continue
		}
		switch k {
		case "MemTotal:":
			total = v
		case "MemAvailable:":
			available = v
			found = true
		}
	}
	if found && total > 0 && total >= available {
		x.Memory = new(Memory)
		x.Memory.Total = total * 1024
		x.Memory.Used = (total - available) * 1024
	} else {
		x.Unavailable["memory"] = "读取失败"
	}
	x.Root = Capacity("/")
	if x.Root == nil {
		x.Unavailable["root"] = "读取失败"
	}
	counters := map[string][2]uint64{}
	for _, line := range strings.Split(read("/proc/net/dev"), "\n") {
		name, data, ok := strings.Cut(line, ":")
		name = strings.TrimSpace(name)
		if !ok || name == "lo" {
			continue
		}
		if _, err := os.Stat("/sys/class/net/" + name + "/device"); err != nil {
			continue
		}
		f := strings.Fields(data)
		if len(f) < 9 {
			continue
		}
		rx, e := strconv.ParseUint(f[0], 10, 64)
		tx, e2 := strconv.ParseUint(f[8], 10, 64)
		if e == nil && e2 == nil {
			counters[name] = [2]uint64{rx, tx}
		}
	}
	dt := now.Sub(s.at).Seconds()
	if rx, tx, ok := rates(s.net, counters, dt); ok {
		x.Network = new(Network)
		x.Network.RX = rx
		x.Network.TX = tx
	} else {
		x.Unavailable["network"] = "等待有效网络采样"
	}
	s.at, s.net = now, counters
	return x
}

func rates(prev, next map[string][2]uint64, seconds float64) (uint64, uint64, bool) {
	if len(prev) == 0 || len(prev) != len(next) || seconds <= 0 {
		return 0, 0, false
	}
	var rx, tx uint64
	for n, c := range next {
		p, ok := prev[n]
		if !ok || c[0] < p[0] || c[1] < p[1] {
			return 0, 0, false
		}
		rx += c[0] - p[0]
		tx += c[1] - p[1]
	}
	return uint64(float64(rx) / seconds), uint64(float64(tx) / seconds), true
}
