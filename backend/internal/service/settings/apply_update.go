package settings

import (
	"context"
	"os"
	"path/filepath"
	"runtime"

	"connectrpc.com/connect"

	settingsifacev1 "github.com/justmart/backend/gen/settings_iface/v1"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/update"
)

// ApplyUpdate starts (or joins) the ONE background download of the latest
// release, which verifies it and stages it next to the running binary
// (justmart.exe.new); the portable launcher swaps it in on the next start.
// Windows + portable only, OWNER-only (proto). It does NOT restart the server.
//
// Since v2.0.2 (card P5) the download is detached from this request: closing
// the tab, a phone going to sleep or the tunnel's request limit no longer
// cancels it, and a second click joins the running download. background=true
// (frontend_v2) returns at once and the screen reads progress from
// CheckUpdate.download; background=false (the old /lama screens) waits for
// the end as before.
func (s *SettingsService) ApplyUpdate(
	ctx context.Context,
	req *connect.Request[settingsifacev1.ApplyUpdateRequest],
) (*connect.Response[settingsifacev1.ApplyUpdateResponse], error) {
	if runtime.GOOS != "windows" {
		return nil, errUpdateNotSupported()
	}
	if s.updateCfg.Disabled {
		return nil, settingsErr(connect.CodeFailedPrecondition, "settings.updates_disabled", &settingsifacev1.SettingsServiceErr{
			Error: &settingsifacev1.SettingsServiceErr_UpdatesDisabled{UpdatesDisabled: &settingsifacev1.UpdatesDisabledErr{}},
		})
	}

	// A download already running is joined without asking GitHub again.
	dl := s.downloader()
	if p := dl.Snapshot(); p.State == update.StateDownloading || p.State == update.StateVerifying {
		return s.applyResult(ctx, req.Msg.GetBackground(), dl, update.Info{Latest: p.Version}, "")
	}

	// A fresh successful check from the cache is fine; anything else (a cached
	// failure, nothing cached) asks GitHub again now.
	info, err := s.latestRelease(ctx, false)
	if err != nil || !info.Checked {
		info, err = s.latestRelease(ctx, true)
	}
	if err != nil || !info.Checked {
		return nil, settingsErr(connect.CodeUnavailable, "settings.update_unreachable", &settingsifacev1.SettingsServiceErr{
			Error: &settingsifacev1.SettingsServiceErr_UpdateServerUnreachable{UpdateServerUnreachable: &settingsifacev1.UpdateServerUnreachableErr{}},
		})
	}
	if !info.UpdateAvailable {
		return nil, settingsErr(connect.CodeFailedPrecondition, "settings.up_to_date", &settingsifacev1.SettingsServiceErr{
			Error: &settingsifacev1.SettingsServiceErr_AlreadyUpToDate{AlreadyUpToDate: &settingsifacev1.AlreadyUpToDateErr{Version: s.currentVersion()}},
		})
	}

	exeDir, err := s.stageDir()
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return s.applyResult(ctx, req.Msg.GetBackground(), dl, info, exeDir)
}

// applyResult starts the job (exeDir != "") or joins the running one, then
// answers at once (background) or after the job ends.
func (s *SettingsService) applyResult(
	ctx context.Context, background bool, dl *update.Downloader, info update.Info, exeDir string,
) (*connect.Response[settingsifacev1.ApplyUpdateResponse], error) {
	cur := s.currentVersion()
	var p update.Progress
	var done <-chan struct{}
	if exeDir != "" {
		p, done = dl.Start(info, exeDir, func() {
			// The current version becomes justmart.exe.bak after the launcher
			// swap: record it as the rollback target for "Kembalikan". Detached
			// from the request, like the download.
			_ = common.SetUpdatePrevVersion(context.Background(), s.db, cur)
		})
	} else {
		p, done = dl.Snapshot(), dl.Wait()
	}
	if !background && done != nil {
		select {
		case <-done:
		case <-ctx.Done():
			return nil, connect.NewError(connect.CodeCanceled, ctx.Err())
		}
		p = dl.Snapshot()
	}
	if !background && p.State == update.StateFailed {
		return nil, settingsErr(connect.CodeUnavailable, "settings.update_download_failed", &settingsifacev1.SettingsServiceErr{
			Error: &settingsifacev1.SettingsServiceErr_UpdateDownloadFailed{UpdateDownloadFailed: &settingsifacev1.UpdateDownloadFailedErr{Version: p.Version}},
		})
	}
	staged := ""
	if p.State == update.StateStaged {
		staged = p.Version
	}
	return connect.NewResponse(&settingsifacev1.ApplyUpdateResponse{
		StagedVersion: staged,
		Restarting:    false, // applied on next restart via the launcher swap
		Download:      downloadToProto(p),
	}), nil
}

// stageDir is where the update is staged: the service's test field, config
// update.stage_dir (a test hook for the browser e2e shops), else next to the
// running binary.
func (s *SettingsService) stageDir() (string, error) {
	if s.updateExeDir != "" {
		return s.updateExeDir, nil
	}
	if s.updateCfg.StageDir != "" {
		return s.updateCfg.StageDir, nil
	}
	exePath, err := os.Executable()
	if err != nil {
		return "", err
	}
	return filepath.Dir(exePath), nil
}

// downloader is the service's one background update download.
func (s *SettingsService) downloader() *update.Downloader {
	s.updDLOnce.Do(func() {
		if s.updDL == nil {
			s.updDL = &update.Downloader{Options: s.updateDLOpts}
		}
	})
	return s.updDL
}

func downloadToProto(p update.Progress) *settingsifacev1.UpdateDownload {
	out := &settingsifacev1.UpdateDownload{
		Version:    p.Version,
		BytesDone:  p.Done,
		BytesTotal: p.Total,
		Attempt:    int32(p.Attempt),
	}
	switch p.State {
	case update.StateDownloading:
		out.State = settingsifacev1.UpdateDownloadState_UPDATE_DOWNLOAD_STATE_DOWNLOADING
	case update.StateVerifying:
		out.State = settingsifacev1.UpdateDownloadState_UPDATE_DOWNLOAD_STATE_VERIFYING
	case update.StateStaged:
		out.State = settingsifacev1.UpdateDownloadState_UPDATE_DOWNLOAD_STATE_STAGED
	case update.StateFailed:
		out.State = settingsifacev1.UpdateDownloadState_UPDATE_DOWNLOAD_STATE_FAILED
		switch p.Reason {
		case update.DownloadOffline:
			out.Failure = settingsifacev1.UpdateDownloadFailure_UPDATE_DOWNLOAD_FAILURE_OFFLINE
		case update.DownloadStalled:
			out.Failure = settingsifacev1.UpdateDownloadFailure_UPDATE_DOWNLOAD_FAILURE_STALLED
		case update.DownloadChecksum:
			out.Failure = settingsifacev1.UpdateDownloadFailure_UPDATE_DOWNLOAD_FAILURE_CHECKSUM
		case update.DownloadDisk:
			out.Failure = settingsifacev1.UpdateDownloadFailure_UPDATE_DOWNLOAD_FAILURE_DISK
		default:
			out.Failure = settingsifacev1.UpdateDownloadFailure_UPDATE_DOWNLOAD_FAILURE_SERVER
		}
	}
	return out
}
