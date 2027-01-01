// Package settings implements settings_iface.v1.SettingsService (app-wide
// key/value settings). The shared low-stock-threshold reader lives in
// service/common (also used by ProductService.ListLowStock).
package settings

import (
	"net"
	"sync"
	"time"

	"gorm.io/gorm"

	"github.com/justmart/backend/internal/config"
	"github.com/justmart/backend/internal/update"
)

type SettingsService struct {
	db   *gorm.DB
	mode string // config connector.mode ("" => tcp); set via SetConnectorMode

	// Autoupdater wiring (set via SetUpdate from serve.go). updateAPIBase is the
	// GitHub API root and updateWebBase the github.com root of the fallback
	// redirect, both overridable in tests to point at an httptest server.
	version          string
	updateCfg        config.Update
	updateAPIBase    string
	updateWebBase    string
	updateRetryDelay time.Duration // 0 = update.DefaultRetryDelay (tests shorten it)
	// updateExeDir is where ApplyUpdate stages the download ("" = next to the
	// running binary); a test hook.
	updateExeDir string
	// updCache keeps the last release check (30 min ok / 2 min failed) so the
	// bell on every page and PC does not burn GitHub's 60 calls per hour.
	updCacheOnce sync.Once
	updCache     *update.Cache
	// updDL is the one background update download (v2.0.2, card P5); the
	// screen reads its progress through CheckUpdate.download. updateDLOpts
	// are its options (tests shorten the stall timeout and retry delay).
	updDLOnce    sync.Once
	updDL        *update.Downloader
	updateDLOpts update.DownloadOptions

	// Cloudflare-tunnel wiring (set via SetTunnel). The token is resolved once
	// at boot and handed here, because the panel's real question is whether the
	// SAVED token differs from the one this process is running on — which the
	// database alone cannot answer.
	tunnelBootToken string
	tunnelCfgToken  string
	tunnelEnvSet    bool
	tunnelEnvOff    bool

	// Pengaturan ▸ Aplikasi HP (card JMF-QR): config server.host + port, and
	// how the adapters are listed (nil = the real network; tests replace it).
	listenHost string
	listenPort int
	netProbe   func() ([]NetAdapter, net.IP)

	// The phone app's releases (card JMF17): its GitHub repo, the install
	// folder's APK copies, and its own release cache (the server's CheckUpdate
	// keeps another one: two repos).
	phoneRepo      string
	phoneDir       string
	phoneAPIBase   string // "" = updateAPIBase
	phoneWebBase   string // "" = updateWebBase
	phoneCacheOnce sync.Once
	phoneCache     *update.Cache
}

func NewSettingsService(db *gorm.DB) *SettingsService {
	return &SettingsService{db: db, updateAPIBase: "https://api.github.com", updateWebBase: "https://github.com"}
}

// SetPhoneApp records where the phone app's releases come from (config
// phone_app). Called once from serve.go.
func (s *SettingsService) SetPhoneApp(cfg config.PhoneApp) {
	s.phoneRepo = cfg.Repo
	s.phoneDir = cfg.Dir
	s.phoneAPIBase = cfg.APIBase
	s.phoneWebBase = cfg.WebBase
}

// SetConnectorMode records the configured print mode (config connector.mode) so
// GetPrintingInfo can report it to the Settings ▸ Printing panel. Called once
// from serve.go; defaults to "" (treated as tcp) when unset.
func (s *SettingsService) SetConnectorMode(mode string) { s.mode = mode }

// SetUpdate records the running build version + update config for the
// autoupdater RPCs (CheckUpdate / ApplyUpdate). Called once from serve.go.
func (s *SettingsService) SetUpdate(version string, cfg config.Update) {
	s.version = version
	s.updateCfg = cfg
	if cfg.APIBase != "" {
		s.updateAPIBase = cfg.APIBase
	}
	if cfg.WebBase != "" {
		s.updateWebBase = cfg.WebBase
	}
}

// SetTunnel records the Cloudflare token this process actually booted on plus
// the config/env inputs, so GetTunnelSettings can re-resolve the precedence
// against the current saved value and report whether a restart is pending.
// Called once from the Wire provider.
func (s *SettingsService) SetTunnel(bootToken, cfgToken string, envSet, envOff bool) {
	s.tunnelBootToken = bootToken
	s.tunnelCfgToken = cfgToken
	s.tunnelEnvSet = envSet
	s.tunnelEnvOff = envOff
}
