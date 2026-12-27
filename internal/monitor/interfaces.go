package monitor

import (
	"net"
	"os"
	"strconv"
	"strings"
)

type Link struct {
	Name      string
	Connected bool
	Addresses []string
	Speed     int
}

func internalLink(name string) bool {
	return name == "lo" || strings.HasPrefix(name, "veth") || strings.HasPrefix(name, "docker") || strings.HasPrefix(name, "br-") && len(name) == 15 && strings.Trim(name[3:], "0123456789abcdef") == ""
}
func Interfaces() ([]Link, error) {
	all, err := net.Interfaces()
	if err != nil {
		return nil, err
	}
	links := []Link{}
	for _, d := range all {
		if d.Flags&net.FlagLoopback != 0 || internalLink(d.Name) {
			continue
		}
		dir := "/sys/class/net/" + d.Name + "/"
		row := Link{Name: d.Name, Connected: d.Flags&net.FlagRunning != 0, Addresses: []string{}}
		if carrier, err := os.ReadFile(dir + "carrier"); err == nil {
			row.Connected = strings.TrimSpace(string(carrier)) == "1"
		}
		addrs, e := d.Addrs()
		if e != nil {
			continue
		}
		for _, addr := range addrs {
			if ip, _, err := net.ParseCIDR(addr.String()); err == nil && !ip.IsLoopback() && !ip.IsLinkLocalUnicast() {
				row.Addresses = append(row.Addresses, addr.String())
			}
		}
		if _, e := os.Stat(dir + "device"); e != nil && len(row.Addresses) == 0 {
			continue
		}
		if row.Connected {
			data, _ := os.ReadFile(dir + "speed")
			if n, e := strconv.Atoi(strings.TrimSpace(string(data))); e == nil && n > 0 {
				row.Speed = n
			}
		}
		links = append(links, row)
	}
	return links, nil
}
