package native

import "strings"

type Change struct{ Path, Kind, Removed, Added string }
type Changes struct {
	Files   []Change
	Actions []string
	Error   string
}

// Only pass generated configuration here. Opaque files containing credentials use Masked.
func (c *Changes) Diff(path, old, next string) {
	if old == next {
		return
	}
	kind := "修改"
	if old == "" {
		kind = "创建"
	}
	// Keep unrelated native configuration out of the response.
	delta := func(a, b string) string {
		counts := map[string]int{}
		for line := range strings.Lines(b) {
			counts[strings.TrimSuffix(line, "\n")]++
		}
		var out strings.Builder
		for line := range strings.Lines(a) {
			k := strings.TrimSuffix(line, "\n")
			if counts[k] > 0 {
				counts[k]--
			} else {
				out.WriteString(line)
			}
		}
		return out.String()
	}
	c.Files = append(c.Files, Change{path, kind, delta(old, next), delta(next, old)})
}
func (c *Changes) Masked(path, kind string) {
	c.Files = append(c.Files, Change{Path: path, Kind: kind})
}
