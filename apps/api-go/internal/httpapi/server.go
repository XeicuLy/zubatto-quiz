// Package httpapi は、HTTP の要求を受けて返事をする入口。
package httpapi

import (
	"encoding/json"
	"net/http"
)

// NewHandler は、API のすべての経路を持つ handler を返す。
func NewHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", handleHealth)
	return mux
}

func handleHealth(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	json.NewEncoder(w).Encode(map[string]bool{"ok": true})
}
