package main

import "testing"

func TestLocale(t *testing.T) {
	for _, tc := range []struct {
		all, messages, lang string
		want                bool
	}{
		{"", "", "zh_CN.UTF-8", true}, {"", "en_US", "zh_CN", false}, {"zh-Hans", "C", "en", true}, {"C.UTF-8", "zh_CN", "zh_CN", false}, {"", "", "fr_FR", false},
	} {
		t.Setenv("LC_ALL", tc.all)
		t.Setenv("LC_MESSAGES", tc.messages)
		t.Setenv("LANG", tc.lang)
		if chinese() != tc.want {
			t.Errorf("wrong language for %+v", tc)
		}
	}
}
