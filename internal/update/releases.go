package update

import (
	"barenas/internal/config"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os/exec"
	"regexp"
	"strings"
	"time"
)

const repo = "Leovikii/barenas"
const releases = "https://api.github.com/repos/" + repo + "/releases"

var version = regexp.MustCompile(`^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-(dev|alpha|beta|rc)\.(0|[1-9][0-9]*))?$`)

func newer(a, b string) bool {
	x, y := version.FindStringSubmatch(a), version.FindStringSubmatch(b)
	if x == nil || y == nil {
		return false
	}
	for i := 1; i < len(x); i++ {
		if x[i] == y[i] {
			continue
		}
		if i == 4 {
			rank := []string{"dev", "alpha", "beta", "rc", ""}
			for _, v := range rank {
				if v == x[i] {
					return false
				}
				if v == y[i] {
					return true
				}
			}
		}
		if len(x[i]) != len(y[i]) {
			return len(x[i]) > len(y[i])
		}
		return x[i] > y[i]
	}
	return false
}
func Valid(tag string) bool {
	return len(tag) <= 100 && !strings.Contains(tag, "-dev.") && newer(tag, config.Version)
}

type Release struct {
	Tag        string `json:"tag_name"`
	Draft      bool
	Prerelease bool
	Body       string
	Assets     []struct{ Name string }
}
type Candidate struct {
	Version string `json:"version"`
	Summary string `json:"summary"`
}

func filename(tag, arch string) string {
	return "barenas_" + strings.Replace(tag, "-", "~", 1) + "_" + arch + ".deb"
}
func Best(list []Release, arch string, preview bool) Candidate {
	var best Candidate
	for _, r := range list {
		if r.Draft || !Valid(r.Tag) || r.Prerelease != strings.Contains(r.Tag, "-") || r.Prerelease && !preview || best.Version != "" && !newer(r.Tag, best.Version) {
			continue
		}
		var deb, sums bool
		for _, a := range r.Assets {
			switch a.Name {
			case filename(r.Tag, arch):
				deb = true
			case "SHA256SUMS":
				sums = true
			}
		}
		if deb && sums {
			body := strings.TrimSpace(strings.SplitN(r.Body, "\n\n", 2)[0])
			chars := []rune(body)
			if len(chars) > 300 {
				body = string(chars[:300]) + "…"
			}
			best = Candidate{r.Tag, body}
		}
	}
	return best
}
func trusted(u *url.URL) bool {
	return u.Scheme == "https" && u.User == nil && (u.Host == "api.github.com" || u.Host == "github.com" || u.Host == "release-assets.githubusercontent.com")
}

var client = &http.Client{Timeout: 90 * time.Second, CheckRedirect: func(r *http.Request, via []*http.Request) error {
	if len(via) > 5 || !trusted(r.URL) {
		return errors.New("invalid release redirect")
	}
	return nil
}}

func download(ctx context.Context, addr string, w io.Writer, max int64) error {
	req, err := http.NewRequestWithContext(ctx, "GET", addr, nil)
	if err != nil || !trusted(req.URL) {
		return errors.New("invalid release URL")
	}
	res, err := client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return errors.New(res.Status)
	}
	n, err := io.Copy(w, io.LimitReader(res.Body, max+1))
	if n > max {
		return errors.New("oversized release")
	}
	return err
}
func architecture(ctx context.Context) (string, error) {
	b, e := exec.CommandContext(ctx, "/usr/bin/dpkg", "--print-architecture").Output()
	return strings.TrimSpace(string(b)), e
}
func Check(ctx context.Context) ([]Release, string, error) {
	arch, e := architecture(ctx)
	if e != nil {
		return nil, "", e
	}
	var buf strings.Builder
	if e = download(ctx, releases+"?per_page=20", &buf, 4<<20); e != nil {
		return nil, "", e
	}
	var list []Release
	e = json.Unmarshal([]byte(buf.String()), &list)
	if list == nil {
		return nil, "", errors.New("invalid release list")
	}
	return list, arch, e
}
