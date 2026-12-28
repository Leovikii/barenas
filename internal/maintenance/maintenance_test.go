package maintenance

import "testing"

func TestLogs(t *testing.T) {
	if args(Request{Source: "../../passwd"}) != nil {
		t.Fatal("unsafe source")
	}
	for _, s := range []string{"Authorization: Basic abc", "API_KEY=abc", "temporary password: abc", "http://u:abc@nas", "Cookie: abc", "设置码 abc"} {
		if Redact(s) != "[敏感内容已隐藏]" {
			t.Fatal(s)
		}
	}
	if Redact("standby") != "standby" {
		t.Fatal("message")
	}
}
func TestFields(t *testing.T) {
	v := fields("LastTriggerUSec=Mon 2026-12-28 11:57:03 UTC\nResult=success\nNextElapseUSecRealtime=n/a\n")
	if v["LastTriggerUSec"] != "2026-12-28T11:57:03Z" || v["Result"] != "success" || v["NextElapseUSecRealtime"] != "" {
		t.Fatal(v)
	}
}
