// Package maintenance is the server-wide "sedang memulihkan data" switch.
//
// A restore replaces every row in the database, so nothing else may read or
// write while it runs. Gate is an HTTP middleware around /api: while it is
// closed every request is refused with Unavailable + the stable token
// "maintenance.restoring" (the frontend shows its maintenance screen on that
// token), and Close waits for the requests already running to finish before
// it returns. Background loops (the backup scheduler) ask Closed() and skip a
// tick instead of racing the restore.
package maintenance

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	"connectrpc.com/connect"
)

// Token is the error message every refused request carries.
const Token = "maintenance.restoring"

// Gate counts running /api requests and refuses new ones while closed.
type Gate struct {
	mu       sync.Mutex
	cond     *sync.Cond
	closed   bool
	inflight int
	// exempt procedures pass through even while closed and are not counted:
	// the restore call itself, the public status poll, the health ping and
	// the print connector's long-lived stream.
	exempt []string
}

// NewGate returns an open gate. exemptPrefixes are matched against the
// request path (after /api is stripped), e.g. "/backup_iface.v1.BackupService/RestoreBackup".
func NewGate(exemptPrefixes ...string) *Gate {
	g := &Gate{exempt: exemptPrefixes}
	g.cond = sync.NewCond(&g.mu)
	return g
}

// DefaultExempt is what the server passes to NewGate.
var DefaultExempt = []string{
	"/backup_iface.v1.BackupService/RestoreBackup",
	"/backup_iface.v1.BackupService/GetRestoreStatus",
	"/health_iface.v1.HealthService/",
	"/connector_iface.v1.ConnectorService/",
}

func (g *Gate) isExempt(path string) bool {
	for _, p := range g.exempt {
		if strings.HasPrefix(path, p) {
			return true
		}
	}
	return false
}

// Closed reports whether a restore holds the gate.
func (g *Gate) Closed() bool {
	if g == nil {
		return false
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.closed
}

// ErrBusy: the gate is already closed (a second restore was asked for).
var ErrBusy = errors.New("maintenance already in progress")

// ErrDrainTimeout: requests were still running when the wait ran out; the
// gate has been re-opened.
var ErrDrainTimeout = errors.New("requests still running")

// Close refuses new requests and waits (up to wait) until the running ones
// finished. On a timeout it re-opens the gate and returns ErrDrainTimeout,
// so a stuck request never leaves the shop locked out.
func (g *Gate) Close(ctx context.Context, wait time.Duration) error {
	g.mu.Lock()
	if g.closed {
		g.mu.Unlock()
		return ErrBusy
	}
	g.closed = true
	deadline := time.Now().Add(wait)
	// sync.Cond has no timed wait: a ticker goroutine wakes the waiter so it
	// can look at the clock and the context.
	stop := make(chan struct{})
	go func() {
		t := time.NewTicker(50 * time.Millisecond)
		defer t.Stop()
		for {
			select {
			case <-stop:
				return
			case <-t.C:
				g.cond.Broadcast()
			}
		}
	}()
	defer close(stop)
	for g.inflight > 0 {
		if time.Now().After(deadline) || ctx.Err() != nil {
			g.closed = false
			g.mu.Unlock()
			return ErrDrainTimeout
		}
		g.cond.Wait()
	}
	g.mu.Unlock()
	return nil
}

// Open lets requests through again.
func (g *Gate) Open() {
	g.mu.Lock()
	g.closed = false
	g.mu.Unlock()
}

var errorWriter = connect.NewErrorWriter()

// Middleware wraps the /api handler (paths already stripped of /api).
func (g *Gate) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if g.isExempt(r.URL.Path) {
			next.ServeHTTP(w, r)
			return
		}
		g.mu.Lock()
		if g.closed {
			g.mu.Unlock()
			_ = errorWriter.Write(w, r, connect.NewError(connect.CodeUnavailable, errors.New(Token)))
			return
		}
		g.inflight++
		g.mu.Unlock()
		defer func() {
			g.mu.Lock()
			g.inflight--
			g.mu.Unlock()
			g.cond.Broadcast()
		}()
		next.ServeHTTP(w, r)
	})
}
