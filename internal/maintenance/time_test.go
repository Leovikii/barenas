package maintenance

import (
	"encoding/json"
	"log"
	"strings"
	"testing"
	"time"
)

func TestPolicyAndZone(t *testing.T) {
	var b strings.Builder
	old := log.Writer()
	defer log.SetOutput(old)
	log.SetOutput(&b)
	for _, a := range []string{"policy", "idle", "untrusted"} {
		Audit("power", a, time.Now(), "")
	}
	for _, a := range []string{"policy", "idle", "invalid"} {
		if !strings.Contains(b.String(), "action="+a+" ") {
			t.Fatal(b.String())
		}
	}
	PolicyAudit(time.Now(), "failed", 1)
	if !strings.Contains(b.String(), "applied=1 partial=true") {
		t.Fatal(b.String())
	}
	raw := `{"__CURSOR":"abc","__REALTIME_TIMESTAMP":"1000000","MESSAGE":"old text","SYSLOG_IDENTIFIER":"barenas"}`
	d := json.NewDecoder(strings.NewReader(raw + raw))
	for i, want := range []string{"1969-12-31T16:00:01-08:00", "1970-01-01T08:00:01+08:00"} {
		line, _, err := entryAt(d, nil, func() *time.Location { return time.FixedZone("", (16*i-8)*3600) })
		if err != nil || !strings.Contains(line, want) || !strings.Contains(line, "old text") {
			t.Fatal(line, err)
		}
	}
}
