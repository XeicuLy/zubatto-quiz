package httpapi

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestHealth(t *testing.T) {
	// 本物のポートは開かない。rec が、返ってきた返事を書き留める
	req := httptest.NewRequest(http.MethodGet, "/api/health", nil)
	rec := httptest.NewRecorder()

	NewHandler().ServeHTTP(rec, req)

	if got, want := rec.Code, http.StatusOK; got != want {
		t.Errorf("状態コード = %d, want %d", got, want)
	}

	if got, want := rec.Header().Get("Content-Type"), "application/json"; got != want {
		t.Errorf("Content-Type = %q, want %q", got, want)
	}
	// Encode は本文の最後に改行を付けるので、除いて比べる
	if got, want := strings.TrimSpace(rec.Body.String()), `{"ok":true}`; got != want {
		t.Errorf("本文 = %q, want %q", got, want)
	}
}
