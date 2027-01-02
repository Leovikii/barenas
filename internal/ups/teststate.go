package ups

import (
	"context"
	"errors"
	"strings"
	"time"
)

const Quick = "test.battery.start.quick"

var uncertain = errors.New("自检结果未确认，请重新检查")

func testingBattery(values map[string]string) bool {
	return strings.Contains(strings.ToLower(values["ups.test.result"]), "in progress") || strings.Contains(" "+values["ups.status"]+" ", " CAL ")
}
func testResult(before string, seen bool, values map[string]string) (bool, error) {
	v := strings.ToLower(strings.TrimSpace(values["ups.test.result"]))
	if testingBattery(values) || (!seen && (strings.TrimSpace(before) == "" || strings.EqualFold(strings.TrimSpace(before), v))) {
		return false, nil
	}
	switch v {
	case "passed", "done and passed", "completed successfully":
		return true, nil
	case "failed", "done and failed", "aborted", "done and warning", "done and error":
		return true, errors.New("电池自检未通过")
	}
	return false, nil
}
func waitTest(ctx context.Context, device, before string, progress func(string)) error {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	seen := false
	for {
		values := parse(query(ctx, device+"@127.0.0.1"))
		if values["ups.status"] == "" {
			return uncertain
		}
		if testingBattery(values) && !seen {
			seen = true
			progress("自检中")
		}
		if done, e := testResult(before, seen, values); done {
			return e
		}
		select {
		case <-ctx.Done():
			return uncertain
		case <-time.After(2500 * time.Millisecond):
		}
	}
}
