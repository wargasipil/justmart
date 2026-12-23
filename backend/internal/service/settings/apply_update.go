package settings

import (
	"context"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"

	"connectrpc.com/connect"

	settingsifacev1 "github.com/justmart/backend/gen/settings_iface/v1"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/update"
)

// ApplyUpdate downloads + verifies + stages the latest release next to the
// running binary (justmart.exe.new); the portable launcher swaps it in on the
// next start. Windows + portable only, OWNER-only (proto). It does NOT restart
// the server — the swap happens on the next launch (the request's restart flag
// is reserved for a future auto-relaunch; ignored today).
func (s *SettingsService) ApplyUpdate(
	ctx context.Context,
	_ *connect.Request[settingsifacev1.ApplyUpdateRequest],
) (*connect.Response[settingsifacev1.ApplyUpdateResponse], error) {
	if runtime.GOOS != "windows" {
		return nil, errUpdateNotSupported()
	}
	if s.updateCfg.Disabled {
		return nil, settingsErr(connect.CodeFailedPrecondition, "settings.updates_disabled", &settingsifacev1.SettingsServiceErr{
			Error: &settingsifacev1.SettingsServiceErr_UpdatesDisabled{UpdatesDisabled: &settingsifacev1.UpdatesDisabledErr{}},
		})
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

	exeDir := s.updateExeDir
	if exeDir == "" {
		exePath, err := os.Executable()
		if err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		exeDir = filepath.Dir(exePath)
	}
	staged, err := update.Apply(ctx, updateHTTPClient, info, exeDir)
	if err != nil {
		slog.Warn("update: download failed", "error", err)
		return nil, settingsErr(connect.CodeUnavailable, "settings.update_download_failed", &settingsifacev1.SettingsServiceErr{
			Error: &settingsifacev1.SettingsServiceErr_UpdateDownloadFailed{UpdateDownloadFailed: &settingsifacev1.UpdateDownloadFailedErr{Version: info.Latest}},
		})
	}
	// Best-effort: the current version becomes justmart.exe.bak after the launcher
	// swap, so record it as the rollback target for the Updates "Revert" action.
	_ = common.SetUpdatePrevVersion(ctx, s.db, s.currentVersion())

	return connect.NewResponse(&settingsifacev1.ApplyUpdateResponse{
		StagedVersion: staged,
		Restarting:    false, // applied on next restart via the launcher swap
	}), nil
}
