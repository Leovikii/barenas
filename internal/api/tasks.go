package api

import (
	"barenas/internal/storage"
	"context"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"
)

type taskState struct {
	Unconfirmed                                    bool
	Blocks                                         []storage.Block `json:",omitempty"`
	ID, Rate, Started                              int64
	Kind, Target, Stage, Error, Action             string
	Running, Waiting, Canceling, Canceled, Delayed bool
	Index, Total, Changed, Skipped, Partial        int
}
type job struct {
	taskState
	resources []string
	ready     chan bool
	ctx       context.Context
	cancel    context.CancelFunc
	hidden    bool
}
type taskList struct {
	Version int64
	Tasks   []taskState
}

func (s *Server) snapshotLocked() taskList {
	out := taskList{Version: s.taskRevision, Tasks: append([]taskState{}, s.completed...)}
	for _, j := range s.jobs {
		if !j.hidden {
			out.Tasks = append(out.Tasks, j.taskState)
		}
	}
	return out
}
func (s *Server) changedTasks() { s.taskRevision++; s.notify() }
func lane(kind string) string {
	switch kind {
	case "copy", "move":
		return "transfer"
	case "docker":
		return "docker"
	}
	return ""
}
func usesData(j *job) bool {
	return lane(j.Kind) != "" || slices.ContainsFunc(j.resources, func(k string) bool { return strings.HasPrefix(k, "vol:") })
}
func conflict(a, b *job) bool {
	if (slices.Contains(a.resources, "data") && usesData(b)) || (slices.Contains(b.resources, "data") && usesData(a)) {
		return true
	}
	if lane(a.Kind) != "" && lane(a.Kind) == lane(b.Kind) {
		return true
	}
	for _, x := range a.resources {
		if x == "*" || slices.Contains(b.resources, x) || slices.Contains(b.resources, "*") {
			return true
		}
	}
	return false
}
func (s *Server) dispatchLocked() {
	for i, j := range s.jobs {
		if !j.Waiting {
			continue
		}
		if slices.ContainsFunc(s.jobs[:i], func(other *job) bool { return conflict(j, other) }) {
			continue
		}
		j.Waiting = false
		j.ready <- true
	}
}
func (s *Server) admit(w http.ResponseWriter, kind, target, action string, resources ...string) *job {
	s.mu.Lock()
	if len(s.jobs) >= 16 {
		s.mu.Unlock()
		fail(w, 409, "任务队列已满")
		return nil
	}
	if len(resources) == 0 {
		resources = []string{"*"}
	}
	j := &job{taskState: taskState{Kind: kind, Target: target, Action: action, Running: true, Waiting: true, Started: time.Now().UnixMilli(), Delayed: kind == "samba" || kind == "volume"}, resources: resources, ready: make(chan bool, 1), hidden: kind == ""}
	for _, other := range s.jobs {
		if !conflict(other, j) {
			continue
		}
		if lane(kind) != "" && lane(other.Kind) != "" && !(kind == "docker" && other.Kind == "docker" && other.Target == target) {
			continue
		}
		detail := map[string]any{"error": "已有任务正在执行", "conflict": other.Kind, "target": other.Target}
		s.mu.Unlock()
		send(w, 409, detail)
		return nil
	}
	if len(s.jobs) == 0 && s.guard != nil && syscall.Flock(int(s.guard.Fd()), syscall.LOCK_SH|syscall.LOCK_NB) != nil {
		s.mu.Unlock()
		fail(w, 409, "已有任务正在执行")
		return nil
	}
	defer s.mu.Unlock()
	if lane(kind) == "transfer" {
		j.ctx, j.cancel = context.WithCancel(context.Background())
	}
	s.serial++
	j.ID = s.serial
	s.jobs = append(s.jobs, j)
	s.dispatchLocked()
	s.changedTasks()
	return j
}
func (s *Server) finishLocked(j *job, reason string) {
	if !j.Running {
		return
	}
	j.Running = false
	j.Waiting = false
	j.Canceling = false
	j.Error = reason
	j.Unconfirmed = reason == "操作结果未知，请刷新后检查" || reason == "自检结果未确认，请重新检查" || reason == "驱动未确认操作，请核对设备状态"
	s.jobs = slices.DeleteFunc(s.jobs, func(item *job) bool { return item == j })
	if !j.hidden {
		s.completed = append(s.completed, j.taskState)
		if len(s.completed) > 32 {
			s.completed = s.completed[1:]
		}
	}
	s.dispatchLocked()
	if len(s.jobs) == 0 && s.guard != nil {
		syscall.Flock(int(s.guard.Fd()), syscall.LOCK_UN)
	}
	s.changedTasks()
}
func (s *Server) finish(j *job, reason string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.finishLocked(j, reason)
}
func (s *Server) finishPermissions(j *job, p storage.Progress) {
	s.mu.Lock()
	defer s.mu.Unlock()
	j.Index = p.Processed
	j.Skipped = p.Skipped
	j.Changed = p.Changed
	j.Partial = p.Partial
	s.finishLocked(j, p.Error)
}
func (s *Server) stage(j *job, stage string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	j.Stage = stage
	s.changedTasks()
}
func (s *Server) cancelFiles(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ID      int64
		Waiting bool
	}
	if !input(w, r, &req) {
		return
	}
	s.mu.Lock()
	for _, j := range s.jobs {
		if j.ID != req.ID || j.Waiting != req.Waiting || j.Canceling {
			continue
		}
		if j.Waiting {
			j.Canceled = true
			s.finishLocked(j, "")
			j.ready <- false
		} else if j.cancel != nil {
			j.Canceling = true
			j.cancel()
			s.changedTasks()
		} else {
			break
		}
		s.mu.Unlock()
		w.WriteHeader(204)
		return
	}
	s.mu.Unlock()
	fail(w, 409, "任务已变化，请刷新")
}
func accepted(w http.ResponseWriter, r *http.Request, j *job) bool {
	if r.Header.Get("Prefer") != "respond-async" {
		return false
	}
	body := []byte(`{"ID":` + strconv.FormatInt(j.ID, 10) + "}")
	// The handler stays busy after flushing 202. Do not queue the next request on this connection.
	w.Header().Set("Connection", "close")
	w.Header().Set("Content-Length", strconv.Itoa(len(body)))
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusAccepted)
	_, _ = w.Write(body)
	_ = http.NewResponseController(w).Flush()
	return true
}
