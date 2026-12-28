package monitor

import "testing"

func TestUnitStates(t *testing.T) {
	var s Services
	s.unitStates("Id=barenas-auto.timer\nActiveState=active\n\nId=docker.service\nActiveState=inactive\n\nId=smbd.service\nActiveState=active\n")
	if !s.Power || !s.Samba || s.Docker {
		t.Fatal(s)
	}
	var docker Services
	docker.unitStates("Id=docker.service\nActiveState=active\n")
	if !docker.Docker || docker.Power || docker.Samba {
		t.Fatal(docker)
	}
}

func TestCounters(t *testing.T) {
	var s Sampler
	if s.cpu("cpu 1 0 0 1 0 0 0 0") != nil {
		t.Fatal("first")
	}
	if v := s.cpu("cpu 2 0 0 4 0 0 0 0"); v == nil || *v != 25 {
		t.Fatal("delta")
	}
	if s.cpu("cpu 1 0 0 1 0 0 0 0") != nil {
		t.Fatal("reset")
	}
	a, b := map[string][2]uint64{"eth": {1, 2}}, map[string][2]uint64{"eth": {5, 8}}
	if rx, tx, ok := rates(a, b, 2); !ok || rx != 2 || tx != 3 {
		t.Fatal("rates")
	}
	if _, _, ok := rates(b, a, 2); ok {
		t.Fatal("rollback")
	}
}
func TestMount(t *testing.T) {
	if mount("UUID=sample /srv/data ext4 rw 0 0") != "/srv/data" || mount("pool /srv/union fuse.mergerfs rw 0 0") != "/srv/union" || mount("root /srv/docker/layers overlay rw") != "" {
		t.Fatal("unexpected mount selection")
	}
}
func TestInternalLinks(t *testing.T) {
	for _, name := range []string{"lo", "docker0", "br-0123456789ab", "veth12"} {
		if !internalLink(name) {
			t.Fatal(name)
		}
	}
	for _, name := range []string{"enp1s0", "br-home", "bond0", "vlan10"} {
		if internalLink(name) {
			t.Fatal(name)
		}
	}
}
