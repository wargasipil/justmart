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
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	settingsifacev1 "github.com/justmart/backend/gen/settings_iface/v1"
	"github.com/justmart/backend/internal/config"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/servicetest"
	"github.com/justmart/backend/internal/update"
)

// ApplyUpdate's background download (v2.0.2, card P5): detached from the
// request, one job joined by every click, progress on CheckUpdate.download.

// slowRelease serves v2.0.1 through the github.com fallback (API 403) with a
// zip that arrives in pieces; stallAfter > 0 stops sending after that many
// bytes (the stall).
type slowRelease struct {
	srv     *httptest.Server
	zip     []byte
	exe     []byte
	zipGets atomic.Int32
}

func newSlowRelease(t *testing.T, size, chunks int, gap time.Duration, stallAfter int) *slowRelease {
	t.Helper()
	f := &slowRelease{exe: bytes.Repeat([]byte("0123456789abcdef"), size/16)}
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	w, err := zw.CreateHeader(&zip.FileHeader{Name: "justmart-portable-2.0.1/justmart.exe", Method: zip.Store})
	require.NoError(t, err)
	_, _ = w.Write(f.exe)
	require.NoError(t, zw.Close())
	f.zip = buf.Bytes()
	sum := sha256.Sum256(f.zip)
	checksum := hex.EncodeToString(sum[:])
	f.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch p := r.URL.Path; {
		case strings.HasPrefix(p, "/repos/"):
			w.Header().Set("X-RateLimit-Remaining", "0")
			http.Error(w, `{"message":"API rate limit exceeded"}`, http.StatusForbidden)
		case p == "/owner/name/releases/latest":
			w.Header().Set("Location", "/owner/name/releases/tag/v2.0.1")
			w.WriteHeader(http.StatusFound)
		case p == "/owner/name/releases/download/v2.0.1/justmart-portable-2.0.1.zip":
			f.zipGets.Add(1)
			w.Header().Set("Content-Length", strconv.Itoa(len(f.zip)))
			w.WriteHeader(http.StatusOK)
			step := len(f.zip)/chunks + 1
			for off := 0; off < len(f.zip); off += step {
				if stallAfter > 0 && off >= stallAfter {
					<-r.Context().Done()
					return
				}
				end := min(off+step, len(f.zip))
				if _, err := w.Write(f.zip[off:end]); err != nil {
					return
				}
				w.(http.Flusher).Flush()
				time.Sleep(gap)
			}
		case p == "/owner/name/releases/download/v2.0.1/justmart-portable-2.0.1.zip.sha256":
			_, _ = w.Write([]byte(checksum + "  justmart-portable-2.0.1.zip\n"))
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(f.srv.Close)
	return f
}

func (f *slowRelease) service(t *testing.T) *SettingsService {
	db, _ := servicetest.New(t)
	return &SettingsService{
		db:               db,
		version:          "2.0.0",
		updateCfg:        config.Update{Repo: "owner/name"},
		updateAPIBase:    f.srv.URL,
		updateWebBase:    f.srv.URL,
		updateRetryDelay: time.Millisecond,
		updateExeDir:     t.TempDir(),
		updateDLOpts:     update.DownloadOptions{StallTimeout: 400 * time.Millisecond, RetryDelay: 20 * time.Millisecond},
	}
}

func applyUpdate(ctx context.Context, svc *SettingsService, background bool) (*settingsifacev1.ApplyUpdateResponse, error) {
	resp, err := svc.ApplyUpdate(ctx, connect.NewRequest(&settingsifacev1.ApplyUpdateRequest{Background: background}))
	if err != nil {
		return nil, err
	}
	return resp.Msg, nil
}

func skipUnlessWindows(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("self-apply is Windows-only; update's download tests cover the rest")
	}
}

// Perbarui sekarang returns at once; a second click joins the same download;
// CheckUpdate shows the bytes coming in and then STAGED; the rollback
// version is recorded.
// acceptance: UPD-24, UPD-25
func TestApplyUpdate_BackgroundJobJoinedAndReported(t *testing.T) {
	skipUnlessWindows(t)
	t.Parallel()
	f := newSlowRelease(t, 1<<20, 20, 60*time.Millisecond, 0)
	svc := f.service(t)

	began := time.Now()
	first, err := applyUpdate(context.Background(), svc, true)
	require.NoError(t, err)
	require.Less(t, time.Since(began), time.Second, "background apply answers at once")
	require.Equal(t, settingsifacev1.UpdateDownloadState_UPDATE_DOWNLOAD_STATE_DOWNLOADING, first.GetDownload().GetState())
	require.Equal(t, "2.0.1", first.GetDownload().GetVersion())
	require.Empty(t, first.GetStagedVersion())

	second, err := applyUpdate(context.Background(), svc, true)
	require.NoError(t, err)
	require.Equal(t, settingsifacev1.UpdateDownloadState_UPDATE_DOWNLOAD_STATE_DOWNLOADING, second.GetDownload().GetState())

	var sawPartial bool
	require.Eventually(t, func() bool {
		d := checkUpdate(t, svc, false).GetDownload()
		if d.GetState() == settingsifacev1.UpdateDownloadState_UPDATE_DOWNLOAD_STATE_DOWNLOADING &&
			d.GetBytesDone() > 0 && d.GetBytesDone() < d.GetBytesTotal() {
			sawPartial = true
			require.EqualValues(t, len(f.zip), d.GetBytesTotal())
		}
		return d.GetState() == settingsifacev1.UpdateDownloadState_UPDATE_DOWNLOAD_STATE_STAGED
	}, 15*time.Second, 50*time.Millisecond)
	require.True(t, sawPartial, "progress was readable mid-download")
	require.EqualValues(t, 1, f.zipGets.Load(), "two clicks, one download")

	got, err := os.ReadFile(filepath.Join(svc.updateExeDir, update.StagedName))
	require.NoError(t, err)
	require.True(t, bytes.Equal(f.exe, got))
	prev, err := common.GetUpdatePrevVersion(context.Background(), svc.db)
	require.NoError(t, err)
	require.Equal(t, "2.0.0", prev)

	// After staging, Perbarui answers staged without downloading again.
	again, err := applyUpdate(context.Background(), svc, true)
	require.NoError(t, err)
	require.Equal(t, "2.0.1", again.GetStagedVersion())
	require.EqualValues(t, 1, f.zipGets.Load())
}

// An old client (background=false) whose request is cut off (a closed tab,
// the tunnel's limit) does not cancel the download: it still stages.
// acceptance: UPD-25
func TestApplyUpdate_CutOffRequestDoesNotCancel(t *testing.T) {
	skipUnlessWindows(t)
	t.Parallel()
	f := newSlowRelease(t, 512<<10, 15, 60*time.Millisecond, 0)
	svc := f.service(t)

	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	_, err := applyUpdate(ctx, svc, false)
	require.Error(t, err)
	require.Equal(t, connect.CodeCanceled, connect.CodeOf(err))

	require.Eventually(t, func() bool {
		return checkUpdate(t, svc, false).GetDownload().GetState() == settingsifacev1.UpdateDownloadState_UPDATE_DOWNLOAD_STATE_STAGED
	}, 15*time.Second, 50*time.Millisecond)

	// An old client asking again now gets the staged version, as before.
	resp, err := applyUpdate(context.Background(), svc, false)
	require.NoError(t, err)
	require.Equal(t, "2.0.1", resp.GetStagedVersion())
}

// A download that stalls ends FAILED/STALLED on CheckUpdate; an old client
// waiting for it gets the typed download-failed error, as before.
// acceptance: UPD-26
func TestApplyUpdate_StallReportedAsFailed(t *testing.T) {
	skipUnlessWindows(t)
	t.Parallel()
	f := newSlowRelease(t, 256<<10, 10, 10*time.Millisecond, 50<<10)
	svc := f.service(t)

	_, err := applyUpdate(context.Background(), svc, false)
	require.Error(t, err)
	require.Equal(t, connect.CodeUnavailable, connect.CodeOf(err))
	var ce *connect.Error
	require.ErrorAs(t, err, &ce)
	require.Equal(t, "settings.update_download_failed", ce.Message())

	d := checkUpdate(t, svc, false).GetDownload()
	require.Equal(t, settingsifacev1.UpdateDownloadState_UPDATE_DOWNLOAD_STATE_FAILED, d.GetState())
	require.Equal(t, settingsifacev1.UpdateDownloadFailure_UPDATE_DOWNLOAD_FAILURE_STALLED, d.GetFailure())
	require.EqualValues(t, 3, d.GetAttempt())
	require.EqualValues(t, 3, f.zipGets.Load())
	_, statErr := os.Stat(filepath.Join(svc.updateExeDir, update.StagedName))
	require.True(t, os.IsNotExist(statErr))
}

// The proto mapping of every reason.
// acceptance: UPD-26
func TestDownloadToProto_Reasons(t *testing.T) {
	t.Parallel()
	cases := map[update.DownloadReason]settingsifacev1.UpdateDownloadFailure{
		update.DownloadOffline:  settingsifacev1.UpdateDownloadFailure_UPDATE_DOWNLOAD_FAILURE_OFFLINE,
		update.DownloadStalled:  settingsifacev1.UpdateDownloadFailure_UPDATE_DOWNLOAD_FAILURE_STALLED,
		update.DownloadChecksum: settingsifacev1.UpdateDownloadFailure_UPDATE_DOWNLOAD_FAILURE_CHECKSUM,
		update.DownloadDisk:     settingsifacev1.UpdateDownloadFailure_UPDATE_DOWNLOAD_FAILURE_DISK,
		update.DownloadServer:   settingsifacev1.UpdateDownloadFailure_UPDATE_DOWNLOAD_FAILURE_SERVER,
	}
	for r, want := range cases {
		got := downloadToProto(update.Progress{State: update.StateFailed, Reason: r})
		require.Equal(t, want, got.GetFailure(), r.String())
	}
	idle := downloadToProto(update.Progress{})
	require.Equal(t, settingsifacev1.UpdateDownloadState_UPDATE_DOWNLOAD_STATE_UNSPECIFIED, idle.GetState())
}
