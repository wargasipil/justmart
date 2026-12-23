package settings

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	settingsifacev1 "github.com/justmart/backend/gen/settings_iface/v1"
	"github.com/justmart/backend/internal/config"
	"github.com/justmart/backend/internal/service/servicetest"
	"github.com/justmart/backend/internal/update"
)

// fakeGitHub plays api.github.com (/repos/...) and github.com (the
// /owner/name/releases/... redirect and assets) on one httptest server.
type fakeUpdateServer struct {
	srv      *httptest.Server
	apiCalls atomic.Int32
	apiMode  atomic.Value // "ok" | "403" | "404"
	zip      []byte
	checksum string
}

func newFakeUpdateServer(t *testing.T, mode string) *fakeUpdateServer {
	t.Helper()
	f := &fakeUpdateServer{}
	f.apiMode.Store(mode)
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	w, err := zw.Create("justmart-portable-2.0.1/justmart.exe")
	require.NoError(t, err)
	_, _ = w.Write([]byte("NEW-EXE"))
	require.NoError(t, zw.Close())
	f.zip = buf.Bytes()
	sum := sha256.Sum256(f.zip)
	f.checksum = hex.EncodeToString(sum[:])

	f.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch p := r.URL.Path; {
		case strings.HasPrefix(p, "/repos/"):
			f.apiCalls.Add(1)
			switch f.apiMode.Load().(string) {
			case "403":
				w.Header().Set("X-RateLimit-Remaining", "0")
				http.Error(w, `{"message":"API rate limit exceeded"}`, http.StatusForbidden)
			case "404":
				http.Error(w, `{"message":"Not Found"}`, http.StatusNotFound)
			default:
				_, _ = w.Write([]byte(`{"tag_name":"v2.0.1","body":"catatan","html_url":"https://gh/v2.0.1","assets":[]}`))
			}
		case p == "/owner/name/releases/latest":
			w.Header().Set("Location", "/owner/name/releases/tag/v2.0.1")
			w.WriteHeader(http.StatusFound)
		case p == "/owner/name/releases/download/v2.0.1/justmart-portable-2.0.1.zip":
			_, _ = w.Write(f.zip)
		case p == "/owner/name/releases/download/v2.0.1/justmart-portable-2.0.1.zip.sha256":
			_, _ = w.Write([]byte(f.checksum + "  justmart-portable-2.0.1.zip\n"))
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(f.srv.Close)
	return f
}

func (f *fakeUpdateServer) service(webBase string) *SettingsService {
	return &SettingsService{
		version:          "2.0.0",
		updateCfg:        config.Update{Repo: "owner/name"},
		updateAPIBase:    f.srv.URL,
		updateWebBase:    webBase,
		updateRetryDelay: time.Millisecond,
	}
}

func checkUpdate(t *testing.T, svc *SettingsService, force bool) *settingsifacev1.CheckUpdateResponse {
	t.Helper()
	resp, err := svc.CheckUpdate(context.Background(), connect.NewRequest(&settingsifacev1.CheckUpdateRequest{Force: force}))
	require.NoError(t, err)
	return resp.Msg
}

// A refused check says why (RATE_LIMITED, NOT_FOUND) instead of a bare
// checked=false; a closed port says OFFLINE.
// acceptance: UPD-13
func TestCheckUpdate_ReportsTheReason(t *testing.T) {
	t.Parallel()
	limited := newFakeUpdateServer(t, "403")
	msg := checkUpdate(t, limited.service(""), false) // no github.com fallback
	require.False(t, msg.Checked)
	require.Equal(t, settingsifacev1.UpdateCheckFailure_UPDATE_CHECK_FAILURE_RATE_LIMITED, msg.Failure)

	missing := newFakeUpdateServer(t, "404")
	msg = checkUpdate(t, missing.service(""), false)
	require.Equal(t, settingsifacev1.UpdateCheckFailure_UPDATE_CHECK_FAILURE_NOT_FOUND, msg.Failure)

	gone := httptest.NewServer(http.NotFoundHandler())
	gone.Close()
	svc := &SettingsService{version: "2.0.0", updateCfg: config.Update{Repo: "owner/name"}, updateAPIBase: gone.URL, updateRetryDelay: time.Millisecond}
	msg = checkUpdate(t, svc, false)
	require.Equal(t, settingsifacev1.UpdateCheckFailure_UPDATE_CHECK_FAILURE_OFFLINE, msg.Failure)

	ok := newFakeUpdateServer(t, "ok")
	msg = checkUpdate(t, ok.service(""), false)
	require.True(t, msg.Checked)
	require.Equal(t, settingsifacev1.UpdateCheckFailure_UPDATE_CHECK_FAILURE_UNSPECIFIED, msg.Failure)
}

// Rate-limited API: the version comes from the github.com redirect, with the
// asset URLs built by convention, so Perbarui stays possible.
// acceptance: UPD-4
func TestCheckUpdate_FallbackOnRateLimit(t *testing.T) {
	t.Parallel()
	f := newFakeUpdateServer(t, "403")
	msg := checkUpdate(t, f.service(f.srv.URL), false)
	require.True(t, msg.Checked)
	require.True(t, msg.UpdateAvailable)
	require.Equal(t, "2.0.1", msg.LatestVersion)
	require.Empty(t, msg.ReleaseNotes)
	require.Equal(t, f.srv.URL+"/owner/name/releases/tag/v2.0.1", msg.ReleaseUrl)
	require.Equal(t, runtime.GOOS == "windows", msg.CanSelfApply)
}

// The bell on every page shares one upstream call per 30 min; Periksa lagi
// (force) asks again.
// acceptance: UPD-8, UPD-9
func TestCheckUpdate_CachedAndForce(t *testing.T) {
	t.Parallel()
	f := newFakeUpdateServer(t, "ok")
	svc := f.service("")
	for i := 0; i < 5; i++ {
		require.True(t, checkUpdate(t, svc, false).Checked)
	}
	require.EqualValues(t, 1, f.apiCalls.Load())
	checkUpdate(t, svc, true)
	require.EqualValues(t, 2, f.apiCalls.Load())
}

// Perbarui sekarang works through the fallback (asset URLs by convention) and
// still verifies the sha256.
// acceptance: UPD-12
func TestApplyUpdate_ThroughTheFallback(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("self-apply is Windows-only; update.TestLookupThenApply_ThroughTheFallbackVerifiesSHA256 covers the rest")
	}
	t.Parallel()
	db, _ := servicetest.New(t)
	f := newFakeUpdateServer(t, "403")
	svc := f.service("")
	svc.db = db
	svc.updateExeDir = t.TempDir()
	// A failed check sits in the cache (no fallback yet): Perbarui asks again
	// rather than refusing on the cached failure.
	require.False(t, checkUpdate(t, svc, false).Checked)
	svc.updateWebBase = f.srv.URL

	resp, err := svc.ApplyUpdate(context.Background(), connect.NewRequest(&settingsifacev1.ApplyUpdateRequest{}))
	require.NoError(t, err)
	require.Equal(t, "2.0.1", resp.Msg.StagedVersion)
	got, err := os.ReadFile(filepath.Join(svc.updateExeDir, update.StagedName))
	require.NoError(t, err)
	require.Equal(t, "NEW-EXE", string(got))

	// A wrong checksum is refused and nothing is staged.
	bad := newFakeUpdateServer(t, "403")
	bad.checksum = strings.Repeat("0", 64)
	svc2 := bad.service(bad.srv.URL)
	svc2.db = db
	svc2.updateExeDir = t.TempDir()
	_, err = svc2.ApplyUpdate(context.Background(), connect.NewRequest(&settingsifacev1.ApplyUpdateRequest{}))
	require.Error(t, err)
	require.Equal(t, connect.CodeUnavailable, connect.CodeOf(err))
	_, statErr := os.Stat(filepath.Join(svc2.updateExeDir, update.StagedName))
	require.True(t, os.IsNotExist(statErr))
}
