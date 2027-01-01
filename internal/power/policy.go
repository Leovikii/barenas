package power

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
)

var policyChanged = errors.New("电源策略已变化，请刷新")

func wolUnit(name string) string { return "barenas-wol-" + name + ".service" }
func policyFile(path string) ([]byte, error) {
	st, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !st.Mode().IsRegular() || st.Size() > 65536 {
		return nil, policyChanged
	}
	return os.ReadFile(path)
}

func (s *State) readPolicy(ctx context.Context) error {
	if err := s.automatic(ctx, Change{Action: "list"}, ""); err != nil {
		return err
	}
	if err := s.network(ctx, Change{Action: "list"}); err != nil {
		return err
	}
	h := sha256.New()
	fmt.Fprintf(h, "%s %v", s.autoRevision, s.Links)
	for _, l := range s.Links {
		b, err := policyFile("/etc/systemd/system/" + wolUnit(l.Name))
		fmt.Fprintf(h, "%s %t %q %t", l.Name, b != nil, b, err != nil && !os.IsNotExist(err))
	}
	s.PolicyRevision = fmt.Sprintf("%x", h.Sum(nil))
	return nil
}

// Validate the whole ordered batch before applying any change.
func (s State) accepts(r Request) bool {
	if r.Revision != s.PolicyRevision || len(r.Changes) == 0 || len(r.Changes) > len(s.Links)+2 {
		return false
	}
	enabled := s.Auto
	seen := map[string]bool{}
	for i, c := range r.Changes {
		switch c.Action {
		case "auto", "disable-auto":
			if i != 0 {
				return false
			}
			enabled = c.Action == "auto"
			if enabled && !c.Schedule.valid() || !enabled && !s.Auto {
				return false
			}
		case "hold":
			if !enabled || len(seen) > 0 || s.Hold == c.Enable {
				return false
			}
			seen["hold"] = true
		case "wol":
			if seen["nic:"+c.ID] {
				return false
			}
			valid := false
			for _, l := range s.Links {
				if l.Name == c.ID && l.Supported && l.Enabled != c.Enable {
					valid = true
					break
				}
			}
			if !valid {
				return false
			}
			seen["nic:"+c.ID] = true
		default:
			return false
		}
	}
	return true
}

func (s *State) policy(ctx context.Context, r Request) error {
	if err := s.readPolicy(ctx); err != nil || r.Action == "list" {
		return err
	}
	if !s.accepts(r) {
		return policyChanged
	}
	current := *s
	for _, c := range r.Changes {
		var next State
		var err error
		if c.Action == "wol" {
			err = next.network(ctx, c)
		} else {
			err = next.automatic(ctx, c, current.autoRevision)
		}
		if err != nil {
			return err
		}
		next = State{}
		if err = next.readPolicy(ctx); err != nil {
			return err
		}
		if !current.matchesChange(next, c) {
			return policyChanged
		}
		s.Applied++
		current = next
	}
	return nil
}
func (s State) matchesChange(next State, c Change) bool {
	switch c.Action {
	case "auto":
		s.Auto = true
		s.Schedule = c.Schedule
	case "disable-auto":
		s.Auto = false
	case "hold":
		s.Hold = c.Enable
	}
	if s.Auto != next.Auto || s.Schedule != next.Schedule || s.Hold != next.Hold || len(s.Links) != len(next.Links) {
		return false
	}
	for i, l := range s.Links {
		if c.Action == "wol" && l.Name == c.ID {
			l.Enabled = c.Enable
		}
		if l != next.Links[i] {
			return false
		}
	}
	return true
}
