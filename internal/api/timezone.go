package api

import (
	"barenas/internal/power"
	"barenas/internal/storage"
	"context"
	"net/http"
	"time"
)

func (s *Server) timezone(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodGet {
		ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
		defer cancel()
		state, reason := power.Timezone(ctx)
		if reason != "" {
			fail(w, 503, reason)
			return
		}
		send(w, 200, state)
		return
	}
	var change power.ZoneChange
	if !input(w, r, &change) {
		return
	}
	var result storage.Result
	if !helper(w, r, map[string]any{"timezone": change}, &result, 12*time.Second) {
		return
	}
	if result.Error != "" {
		fail(w, 409, result.Error)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
