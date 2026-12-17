//go:build justdev_live

// Live runs of `justdev up`: real processes (go build of the server, the
// frontend_v2 Vite dev server, docker compose for Postgres). Not in the unit
// suite; run one at a time:
//
//	go -C backend test -tags justdev_live ./internal/justdev -run TestLiveUp -v -count=1
//
// Cancelling the context is exactly what Ctrl+C does (signal.NotifyContext in
// cmd/justdev), so the teardown checked here is the Ctrl+C path.
package justdev

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func liveRepo() string {
	_, file, _, _ := runtime.Caller(0)
	return filepath.Clean(filepath.Join(filepath.Dir(file), "..", "..", ".."))
}

func liveUp(t *testing.T, sqlite bool) {
	home := os.Getenv("JUSTDEV_LIVE_HOME")
	if home == "" {
		home = filepath.Join(t.TempDir(), "dev")
	}
	e, err := OpenDevEnv(liveRepo(), home)
	if err != nil {
		t.Fatal(err)
	}
	e.State.APIPort = 18191
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	checked := make(chan error, 1)
	r := &Runner{Out: os.Stdout}
	done := make(chan error, 1)
	go func() {
		done <- Up(ctx, UpOptions{Env: e, SQLite: sqlite, WebPort: 15196, R: r, OnReady: func(api, web string) {
			checked <- probe(api, web)
			cancel() // Ctrl+C
		}})
	}()
	select {
	case err := <-checked:
		if err != nil {
			t.Error(err)
		}
	case err := <-done:
		t.Fatalf("up ended before it was ready: %v", err)
	case <-time.After(6 * time.Minute):
		cancel()
		t.Fatal("up did not get ready in 6 minutes")
	}
	if err := <-done; err != nil {
		t.Fatalf("up returned %v", err)
	}
	for _, p := range []int{18191, 15196} {
		if err := portFree(p); err != nil {
			t.Errorf("after Ctrl+C: %v (a process outlived up)", err)
		}
	}
	if !sqlite {
		left, err := Docker{Repo: e.Repo, R: r}.Running(context.Background())
		if err != nil || len(left) > 0 {
			t.Errorf("after Ctrl+C: containers %v, %v", left, err)
		}
	}
}

// probe: the backend answers, the SPA is served, and /api reaches the backend
// through Vite's proxy (signing in as the dev owner).
func probe(api, web string) error {
	for _, u := range []string{api + "/healthz", web + "/"} {
		res, err := http.Get(u)
		if err != nil {
			return err
		}
		res.Body.Close()
		if res.StatusCode != 200 {
			return &probeErr{u, res.Status}
		}
	}
	body := `{"email":"` + DevOwnerEmail + `","password":"` + DevPassword + `"}`
	res, err := http.Post(web+"/api/user_iface.v1.AuthService/Login", "application/json", strings.NewReader(body))
	if err != nil {
		return err
	}
	res.Body.Close()
	if res.StatusCode != 200 {
		return &probeErr{"login through the vite proxy", res.Status}
	}
	return nil
}

type probeErr struct{ what, status string }

func (e *probeErr) Error() string { return e.what + ": " + e.status }

func TestLiveUpSQLite(t *testing.T)   { liveUp(t, true) }
func TestLiveUpPostgres(t *testing.T) { liveUp(t, false) }
