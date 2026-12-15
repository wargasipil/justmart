package maintenance_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/justmart/backend/internal/maintenance"
)

// acceptance: BACKUP-13
func TestGate_RefusesWhileClosedAndDrainsRunningRequests(t *testing.T) {
	g := maintenance.NewGate(maintenance.DefaultExempt...)
	release := make(chan struct{})
	started := make(chan struct{})
	h := g.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/slow" {
			close(started)
			<-release
		}
		w.WriteHeader(http.StatusOK)
	}))

	// A slow request is running when the restore asks for the gate.
	slowDone := make(chan int)
	go func() {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/slow", nil))
		slowDone <- rec.Code
	}()
	<-started

	closed := make(chan error)
	go func() { closed <- g.Close(context.Background(), 5*time.Second) }()

	// Close waits for it.
	select {
	case <-closed:
		t.Fatal("Close returned while a request was still running")
	case <-time.After(150 * time.Millisecond):
	}
	require.True(t, g.Closed())

	// A new request is refused with the token; the exempt status poll passes.
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/sale_iface.v1.SaleService/CompleteSale", strings.NewReader("{}")))
	require.NotEqual(t, http.StatusOK, rec.Code)
	require.Contains(t, rec.Body.String(), maintenance.Token)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/backup_iface.v1.BackupService/GetRestoreStatus", nil))
	require.Equal(t, http.StatusOK, rec.Code)

	close(release)
	require.Equal(t, http.StatusOK, <-slowDone)
	require.NoError(t, <-closed)

	g.Open()
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/x", nil))
	require.Equal(t, http.StatusOK, rec.Code)
}

func TestGate_DrainTimeoutReopens(t *testing.T) {
	g := maintenance.NewGate()
	release := make(chan struct{})
	started := make(chan struct{})
	h := g.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(started)
		<-release
	}))
	go h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/stuck", nil))
	<-started
	require.ErrorIs(t, g.Close(context.Background(), 200*time.Millisecond), maintenance.ErrDrainTimeout)
	require.False(t, g.Closed(), "a stuck request must not leave the shop locked out")
	close(release)

	require.NoError(t, g.Close(context.Background(), time.Second))
	require.ErrorIs(t, g.Close(context.Background(), time.Second), maintenance.ErrBusy)
}
