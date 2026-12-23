package settings

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"time"

	"connectrpc.com/connect"

	settingsifacev1 "github.com/justmart/backend/gen/settings_iface/v1"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/update"
)

// updateHTTPClient bounds the GitHub call so a slow/unreachable network can't
// hang the request. NEVER use it for the release download: its Timeout covers
// reading the body, so v1.7.0..v2.0.1 failed every update on a connection
// slower than ~12 Mbit/s (v2.0.2, card P5: update.NewDownloadClient).
var updateHTTPClient = &http.Client{Timeout: 12 * time.Second}

func (s *SettingsService) currentVersion() string {
	if s.version == "" {
		return "dev"
	}
	return s.version
}

// CheckUpdate reports the running version + the latest GitHub release. A remote
// failure is returned softly as checked=false + failure (OFFLINE / RATE_LIMITED
// / NOT_FOUND / SERVER) — never a connect error — so the UI degrades
// gracefully and says why. force skips the server cache. OWNER-only (proto).
func (s *SettingsService) CheckUpdate(
	ctx context.Context,
	req *connect.Request[settingsifacev1.CheckUpdateRequest],
) (*connect.Response[settingsifacev1.CheckUpdateResponse], error) {
	cur := s.currentVersion()

	// Rollback availability is local (a justmart.exe.bak next to the binary) — it
	// works offline and even when updates are disabled, so compute it up front and
	// report it on both branches. The version label is best-effort.
	canRevert := false
	backupVersion := ""
	if runtime.GOOS == "windows" {
		if exePath, err := os.Executable(); err == nil && update.HasBackup(filepath.Dir(exePath)) {
			canRevert = true
			backupVersion, _ = common.GetUpdatePrevVersion(ctx, s.db)
		}
	}

	if s.updateCfg.Disabled {
		return connect.NewResponse(&settingsifacev1.CheckUpdateResponse{
			CurrentVersion: cur,
			Enabled:        false,
			CanRevert:      canRevert,
			BackupVersion:  backupVersion,
		}), nil
	}

	info, err := s.latestRelease(ctx, req.Msg.GetForce())
	canSelfApply := runtime.GOOS == "windows" && info.AssetURL != "" && info.ChecksumURL != ""
	return connect.NewResponse(&settingsifacev1.CheckUpdateResponse{
		CurrentVersion:  cur,
		Checked:         info.Checked,
		UpdateAvailable: info.UpdateAvailable,
		LatestVersion:   info.Latest,
		ReleaseNotes:    info.ReleaseNotes,
		ReleaseUrl:      info.ReleaseURL,
		PublishedAt:     info.PublishedAt,
		Enabled:         true,
		CanSelfApply:    canSelfApply,
		CanRevert:       canRevert,
		BackupVersion:   backupVersion,
		Failure:         failureToProto(err, info.Checked),
		Download:        downloadToProto(s.downloader().Snapshot()),
	}), nil
}

// latestRelease is the one way both CheckUpdate and ApplyUpdate ask GitHub:
// through the service's cache (30 min ok / 2 min failed, one upstream call at a
// time) and update.Lookup (retry + the github.com fallback; it logs failures).
func (s *SettingsService) latestRelease(ctx context.Context, force bool) (update.Info, error) {
	s.updCacheOnce.Do(func() {
		if s.updCache == nil {
			s.updCache = &update.Cache{}
		}
	})
	src := update.Source{
		APIBase:    s.updateAPIBase,
		WebBase:    s.updateWebBase,
		Repo:       s.updateCfg.Repo,
		RetryDelay: s.updateRetryDelay,
	}
	cur := s.currentVersion()
	info, err := s.updCache.Get(ctx, force, func(c context.Context) (update.Info, error) {
		return update.Lookup(c, updateHTTPClient, src, cur)
	})
	if info.Current == "" {
		info.Current = cur
	}
	return info, err
}

func failureToProto(err error, checked bool) settingsifacev1.UpdateCheckFailure {
	if checked {
		return settingsifacev1.UpdateCheckFailure_UPDATE_CHECK_FAILURE_UNSPECIFIED
	}
	switch update.ReasonOf(err) {
	case update.ReasonOffline:
		return settingsifacev1.UpdateCheckFailure_UPDATE_CHECK_FAILURE_OFFLINE
	case update.ReasonRateLimited:
		return settingsifacev1.UpdateCheckFailure_UPDATE_CHECK_FAILURE_RATE_LIMITED
	case update.ReasonNotFound:
		return settingsifacev1.UpdateCheckFailure_UPDATE_CHECK_FAILURE_NOT_FOUND
	default:
		return settingsifacev1.UpdateCheckFailure_UPDATE_CHECK_FAILURE_SERVER
	}
}
