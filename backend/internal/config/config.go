package config

import (
	"fmt"
	"os"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
)

type Server struct {
	// Host is the interface to bind. "0.0.0.0" = all interfaces (LAN/Docker),
	// "127.0.0.1" = this machine only. Empty defaults to "0.0.0.0" (see Load).
	Host string `yaml:"host"`
	Port int    `yaml:"port"`
}

// Web configures the web UI the binary serves. The main app (frontend_v2) is
// always at "/"; the old screens (frontend/) are embedded too and served at
// /lama as an emergency fallback while v2 is new.
type Web struct {
	// LegacyUI serves the old screens at /lama. nil (the key left out, as in
	// every config.yaml written before v2.0.0) = ON, so an upgraded shop keeps
	// the fallback without editing its file. false = /lama redirects to "/".
	// Env JUSTMART_LEGACY_UI overrides (Docker / Fly bake config read-only).
	LegacyUI *bool `yaml:"legacy_ui"`
}

// LegacyUIEnabled reports whether /lama serves the old screens (default on).
func (w Web) LegacyUIEnabled() bool {
	return w.LegacyUI == nil || *w.LegacyUI
}

type Database struct {
	// Driver selects the database engine: "postgres" (default) or "sqlite".
	// Postgres is the multi-user/server deployment; sqlite is the turnkey,
	// zero-dependency single-binary flavor (Path below points at the file).
	Driver string `yaml:"driver"`
	// Path is the SQLite database file (e.g. "./justmart.db"). Only used when
	// Driver is "sqlite". Empty defaults to "./justmart.db".
	Path     string `yaml:"path"`
	Host     string `yaml:"host"`
	Port     int    `yaml:"port"`
	User     string `yaml:"user"`
	Password string `yaml:"password"`
	Name     string `yaml:"name"`
	SSLMode  string `yaml:"sslmode"`
	// AutoMigrate runs goose migrations on server boot. Pointer so unset is
	// distinguishable; the default is OFF (migrations are run explicitly via
	// `cmd/server migrate`). Set `auto_migrate: true` to migrate on boot — the
	// turnkey Docker / Windows configs do this. Read via ShouldAutoMigrate.
	AutoMigrate *bool `yaml:"auto_migrate"`
}

// DriverName normalizes the configured engine; empty => "postgres" (back-compat
// with existing configs that predate the driver selector).
func (d Database) DriverName() string {
	if d.Driver == "" {
		return "postgres"
	}
	return d.Driver
}

// IsSQLite reports whether the configured engine is SQLite.
func (d Database) IsSQLite() bool { return d.DriverName() == "sqlite" }

// SQLitePath returns the configured file path, defaulting to ./justmart.db.
func (d Database) SQLitePath() string {
	if d.Path == "" {
		return "./justmart.db"
	}
	return d.Path
}

// ShouldAutoMigrate reports whether the server should run migrations on boot.
// Defaults to FALSE when unset — the server does not migrate on start unless
// `auto_migrate: true` is set (turnkey deploys). Otherwise run `cmd/server migrate`.
func (d Database) ShouldAutoMigrate() bool {
	return d.AutoMigrate != nil && *d.AutoMigrate
}

type Auth struct {
	JWTSecret       string        `yaml:"jwt_secret"`
	AccessTokenTTL  time.Duration `yaml:"access_token_ttl"`
	RefreshTokenTTL time.Duration `yaml:"refresh_token_ttl"`
}

type Bootstrap struct {
	OwnerEmail    string `yaml:"owner_email"`
	OwnerPassword string `yaml:"owner_password"`
}

type Printer struct {
	Enabled bool          `yaml:"enabled"`
	Address string        `yaml:"address"`        // host:port (raw TCP, typically port 9100)
	Width   int           `yaml:"width"`          // chars per line (32 for 58mm, 48 for 80mm)
	Timeout time.Duration `yaml:"timeout"`        // dial+write timeout
	Header  []string      `yaml:"header"`         // shop name/address lines printed on top
	Footer  []string      `yaml:"footer"`         // closing lines (e.g. "Thank you!")
	OpenDrawer bool       `yaml:"open_drawer"`    // send drawer-kick command after print
}

// Backup controls where BackupService writes per-timestamp backup directories.
// Empty Directory defaults to ./backups (CWD-relative, matches the legacy
// `make backup` behavior). Docker uses /var/lib/justmart/backups; Windows uses
// C:\ProgramData\Justmart\backups.
//
// PgToolsDir is where the in-app Create-backup feature caches the pg_dump
// binary it auto-downloads when none is found on PATH / bundled next to the
// justmart binary. Empty defaults to <UserCacheDir>/justmart/pgtools
// (Windows → %LOCALAPPDATA%\justmart\pgtools; Linux → ~/.cache/justmart/pgtools).
// Docker never triggers the auto-download (pg_dump is on PATH there), so this
// dir stays empty in containers.
type Backup struct {
	Directory  string `yaml:"directory"`
	PgToolsDir string `yaml:"pg_tools_dir"`
	// PreUpgrade: back the database up at boot before migrations upgrade it to
	// a newer release, and put that backup back when the upgrade fails
	// (internal/upgrade). nil = on. `false` is the escape hatch for a host that
	// cannot take the backup (no pg_dump, disk too small): the upgrade then
	// runs unprotected, as before. Env JUSTMART_BACKUP_PRE_UPGRADE.
	PreUpgrade *bool `yaml:"pre_upgrade"`
}

// PreUpgradeEnabled reports whether the pre-upgrade backup runs (default on).
func (b Backup) PreUpgradeEnabled() bool {
	return b.PreUpgrade == nil || *b.PreUpgrade
}

// Events configures the in-process event bus (internal/events): the embedded
// san_message broker keeps its topic logs under Dir. Empty defaults to
// ./event_data (CWD-relative, like backups). Override with JUSTMART_EVENTS_DIR.
// The event_outbox table in the database is the source of truth: losing this
// folder loses nothing, the relay republishes every event not yet applied.
type Events struct {
	Dir string `yaml:"dir"`
}

// Connector controls how SaleService.PrintReceipt dispatches the rendered
// receipt. Three modes:
//   - "tcp" (default): legacy raw-TCP-to-IP:9100 path (printer.Address).
//   - "connector": push the rendered bytes to a connected print connector (a
//     separate program by the printer; see cmd/connector). Connectors connect
//     freely (no auth) — suitable for a trusted single-shop LAN.
//   - "usb": print directly to a locally-installed printer via the OS spooler
//     (Windows only; internal/spooler). For the single-PC turnkey deploy where
//     the server runs on the same machine as a USB/local printer — no separate
//     connector process. PrinterName picks the target ("" = the host default).
type Connector struct {
	Mode        string `yaml:"mode"`         // "tcp" (default) | "connector" | "usb"
	PrinterName string `yaml:"printer_name"` // usb mode: local printer to spool to ("" = host default)
}

// Update controls the in-app autoupdater (portable Windows flavor). The checker
// queries GitHub Releases for the latest version and the OWNER can self-apply it.
// Disabled (NOT Enabled) so the zero value = on: a plain bool can't tell an
// absent YAML key from an explicit false, and we want updates on by default;
// set disabled: true for air-gapped shops to suppress all outbound calls.
type Update struct {
	Disabled bool   `yaml:"disabled"` // true = never call out
	Repo     string `yaml:"repo"`     // GitHub "owner/name"; default below
	// APIBase / WebBase point the release check somewhere other than
	// https://api.github.com / https://github.com. Test hooks (the browser e2e
	// shops use a fake GitHub); leave them out in a real config.yaml.
	APIBase string `yaml:"api_base"`
	WebBase string `yaml:"web_base"`
	// StageDir is where "Perbarui sekarang" stages justmart.exe.new instead of
	// next to the running binary. A test hook (the browser e2e shops); leave
	// it out in a real config.yaml: the launcher looks next to justmart.exe.
	StageDir string `yaml:"stage_dir"`
}

// PhoneApp is where the Justmart phone app's releases come from (card JMF17):
// GitHub releases `app-vX.Y.Z` of Repo (asked through the same switch as the
// server's own updates: update.disabled turns this off too), and Dir, a
// folder of APKs the server hands out itself at /app/justmart.apk so phones
// on the shop Wi-Fi can install with no internet ("" = the `app` folder next
// to the running binary).
type PhoneApp struct {
	Repo string `yaml:"repo"` // default wargasipil/justmart_flutter
	Dir  string `yaml:"dir"`
	// APIBase / WebBase point the phone-app release check elsewhere than
	// update.api_base / web_base (https://api.github.com / github.com). Test
	// hooks (the app's acceptance servers); leave them out in a real config.
	APIBase string `yaml:"api_base"`
	WebBase string `yaml:"web_base"`
}

// License configures the getresolved licence guard used by the LICENSED
// distribution flavor. The block is parsed by every build but only ACTED ON by
// one compiled with `-tags license` (internal/licensegate), so a single
// config.yaml shape works for both and an ordinary build ignores it entirely.
//
// There is deliberately no product key here: the SDK requires a build to know
// what it is from its own source, or an operator could rename it into whatever
// their licence happens to say. See licensegate.ProductKey.
type License struct {
	// BaseURL is the licensing server root. Empty defaults to
	// licensegate.DefaultBaseURL.
	BaseURL string `yaml:"base_url"`
	// ID pre-seeds activation (GR-XXXX-XXXX-XXXX-XXXX) so an unattended install
	// never shows the activation page. Empty = ask the operator in a browser.
	ID string `yaml:"id"`
	// CacheDir holds the install token + last-good signed claim. Relative to the
	// binary's CWD, like database.path, so the portable folder stays self-contained.
	CacheDir string `yaml:"cache_dir"`
	// Grace is how long to keep running while the licensing server is
	// UNREACHABLE. It never extends a licence past its paid-through date.
	Grace time.Duration `yaml:"grace"`
	// RecheckInterval is how often a running server re-verifies.
	RecheckInterval time.Duration `yaml:"recheck_interval"`
	// ActivationTimeout bounds the wait for an operator at first run. 0 = wait
	// until the process is signalled.
	ActivationTimeout time.Duration `yaml:"activation_timeout"`
	// Headless suppresses opening a browser at activation (URL is logged).
	Headless bool `yaml:"headless"`
}

// Business is the shop's business type: which business pack the app runs
// (CLAUDE.md "Business packs"). It is set ONLY here (or by
// $JUSTMART_BUSINESS_TYPE): there is no switch in Pengaturan. Changing it =
// edit this file and restart. Empty on an install that predates the key: the
// server then copies the type the shop had in its database into this file once
// (internal/business), and reads only the file afterwards.
type Business struct {
	// Type is "pharmacy" (apotek), "retail" (toko) or "restaurant". The
	// restaurant pack is not in this build yet: the parser accepts it and the
	// server refuses to start with a clear message.
	Type string `yaml:"type"`
}

// Business types accepted in business.type.
const (
	BusinessPharmacy   = "pharmacy"
	BusinessRetail     = "retail"
	BusinessRestaurant = "restaurant"
)

// NormalizeBusinessType lower-cases and trims a business.type value and checks
// it is one of the known types. "" stays "" (not set).
func NormalizeBusinessType(v string) (string, error) {
	t := strings.ToLower(strings.TrimSpace(v))
	switch t {
	case "", BusinessPharmacy, BusinessRetail, BusinessRestaurant:
		return t, nil
	}
	return "", fmt.Errorf("business.type %q is not one of pharmacy, retail, restaurant", v)
}

type Config struct {
	// SourcePath is the file this config was read from ("" when built in
	// code). The business-type migration writes the type back into it. Derived.
	SourcePath string `yaml:"-"`
	// BusinessFromEnv: business.type came from $JUSTMART_BUSINESS_TYPE, so the
	// file is not the place to write it. Derived.
	BusinessFromEnv bool `yaml:"-"`

	// CloudflareTunnelToken, when non-empty, makes the server run a Cloudflare
	// Tunnel alongside the HTTP listener (pkgs/cloudflare_tunnel), so a shop
	// behind NAT/CGNAT is reachable on a public hostname without port
	// forwarding. Empty (the default) = no tunnel. It is a credential — prefer
	// $JUSTMART_CLOUDFLARE_TUNNEL_TOKEN over writing it into config.yaml.
	//
	// A token saved in Settings ▸ Remote access (app_settings) takes precedence
	// over this file — see common.ResolveTunnel for the full order.
	CloudflareTunnelToken string `yaml:"cloudflare_tunnel_token"`

	// CloudflareTunnelFromEnv / CloudflareTunnelDisabledByEnv record HOW the
	// field above was decided, which the YAML alone can no longer tell you once
	// applyEnvOverrides has collapsed both sources into one string. The Settings
	// panel needs the distinction to explain why a saved token is being ignored:
	// an env token outranks it, and an env "off" disables the tunnel outright.
	// Derived, never read from the file.
	CloudflareTunnelFromEnv       bool `yaml:"-"`
	CloudflareTunnelDisabledByEnv bool `yaml:"-"`

	Server    Server    `yaml:"server"`
	Web       Web       `yaml:"web"`
	Database  Database  `yaml:"database"`
	Auth      Auth      `yaml:"auth"`
	Bootstrap Bootstrap `yaml:"bootstrap"`
	Printer   Printer   `yaml:"printer"`
	Connector Connector `yaml:"connector"`
	Backup    Backup    `yaml:"backup"`
	Events    Events    `yaml:"events"`
	Update    Update    `yaml:"update"`
	PhoneApp  PhoneApp  `yaml:"phone_app"`
	License   License   `yaml:"license"`
	Business  Business  `yaml:"business"`
}

func (d Database) DSN() string {
	return fmt.Sprintf(
		"host=%s port=%d user=%s password=%s dbname=%s sslmode=%s",
		d.Host, d.Port, d.User, d.Password, d.Name, d.SSLMode,
	)
}

// SQLiteDSN builds the modernc/glebarez DSN. PRAGMAs are set per-connection via
// the `_pragma` query params: foreign_keys ON (FK CASCADE relies on it), WAL
// (concurrent readers + one writer), and a busy_timeout so concurrent write
// transactions retry instead of erroring with "database is locked".
func (d Database) SQLiteDSN() string {
	return fmt.Sprintf(
		"file:%s?_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)",
		d.SQLitePath(),
	)
}

func Load(path string) (*Config, error) {
	if path == "" {
		path = os.Getenv("JUSTMART_CONFIG")
		if path == "" {
			path = "config.yaml"
		}
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, fmt.Errorf("open config %s: %w", path, err)
	}
	defer f.Close()

	var c Config
	if err := yaml.NewDecoder(f).Decode(&c); err != nil {
		return nil, fmt.Errorf("decode config %s: %w", path, err)
	}
	c.SourcePath = path
	// cloudflare_tunnel_token: "off" in the file means "no tunnel from this
	// file", the same words the env var takes. Before v2.1.1 it was read as a
	// token and the server tried to start cloudflared with it. A token saved
	// in Settings ▸ Akses jarak jauh still wins over the file (only the env
	// value "off" stops every source).
	if isDisabledValue(c.CloudflareTunnelToken) {
		c.CloudflareTunnelToken = ""
	}
	applyEnvOverrides(&c)
	applyDefaults(&c)
	bt, err := NormalizeBusinessType(c.Business.Type)
	if err != nil {
		return nil, fmt.Errorf("config %s: %w", path, err)
	}
	c.Business.Type = bt
	return &c, nil
}

// applyEnvOverrides lets the most security-sensitive fields be supplied via
// environment variables instead of the YAML file. This keeps secrets out of a
// baked Docker image (12-factor) while the YAML still drives everything else.
// An empty env var is treated as "not set" and leaves the YAML value intact.
func applyEnvOverrides(c *Config) {
	if v := os.Getenv("JUSTMART_JWT_SECRET"); v != "" {
		c.Auth.JWTSecret = v
	}
	if v := os.Getenv("JUSTMART_DB_DRIVER"); v != "" {
		c.Database.Driver = v
	}
	if v := os.Getenv("JUSTMART_DB_PATH"); v != "" {
		c.Database.Path = v
	}
	if v := os.Getenv("JUSTMART_DB_HOST"); v != "" {
		c.Database.Host = v
	}
	if v := os.Getenv("JUSTMART_DB_PASSWORD"); v != "" {
		c.Database.Password = v
	}
	if v := os.Getenv("JUSTMART_OWNER_EMAIL"); v != "" {
		c.Bootstrap.OwnerEmail = v
	}
	if v := os.Getenv("JUSTMART_OWNER_PASSWORD"); v != "" {
		c.Bootstrap.OwnerPassword = v
	}
	if v := os.Getenv("JUSTMART_BACKUP_DIR"); v != "" {
		c.Backup.Directory = v
	}
	if v := os.Getenv("JUSTMART_PG_TOOLS_DIR"); v != "" {
		c.Backup.PgToolsDir = v
	}
	if v := os.Getenv("JUSTMART_BACKUP_PRE_UPGRADE"); v != "" {
		on := !strings.EqualFold(v, "false") && v != "0" && !strings.EqualFold(v, "off")
		c.Backup.PreUpgrade = &on
	}
	if v := os.Getenv("JUSTMART_EVENTS_DIR"); v != "" {
		c.Events.Dir = v
	}
	if v := os.Getenv("JUSTMART_LEGACY_UI"); v != "" {
		on := !strings.EqualFold(v, "false") && v != "0" && !strings.EqualFold(v, "off")
		c.Web.LegacyUI = &on
	}
	// The business type may come from the environment (a Docker image bakes its
	// config.yaml read-only). It then wins over the file and is never written.
	if v := os.Getenv("JUSTMART_BUSINESS_TYPE"); v != "" {
		c.Business.Type = v
		c.BusinessFromEnv = true
	}
	if v := os.Getenv("JUSTMART_UPDATE_REPO"); v != "" {
		c.Update.Repo = v
	}
	if v := os.Getenv("JUSTMART_UPDATE_DISABLED"); v != "" {
		c.Update.Disabled = v == "1" || strings.EqualFold(v, "true")
	}
	// Licence settings: overridable so a scripted rollout can activate a machine
	// without editing the YAML, and so a staging build can be pointed at a local
	// licensing server. Defaults for the empty cases live in internal/licensegate,
	// not here — the guard is the only thing that reads them.
	if v := os.Getenv("JUSTMART_LICENSE_BASE_URL"); v != "" {
		c.License.BaseURL = v
	}
	if v := os.Getenv("JUSTMART_LICENSE_ID"); v != "" {
		c.License.ID = v
	}
	if v := os.Getenv("JUSTMART_LICENSE_CACHE_DIR"); v != "" {
		c.License.CacheDir = v
	}
	if v := os.Getenv("JUSTMART_LICENSE_HEADLESS"); v != "" {
		c.License.Headless = v == "1" || strings.EqualFold(v, "true")
	}
	// The env var can also switch the tunnel OFF. Without this it was
	// on-only — an empty value means "not set", so a config.yaml carrying a
	// token could not be overridden, and any automated run on that machine
	// (recording an FAQ video, a local test pass) silently published the dev
	// database on a public hostname. "off" is the way to say no.
	if v := os.Getenv("JUSTMART_CLOUDFLARE_TUNNEL_TOKEN"); v != "" {
		if isDisabledValue(v) {
			c.CloudflareTunnelToken = ""
			c.CloudflareTunnelDisabledByEnv = true
		} else {
			c.CloudflareTunnelToken = v
			c.CloudflareTunnelFromEnv = true
		}
	}
}

// isDisabledValue reports whether an env value is an explicit "no" rather than
// a credential. Kept deliberately narrow: a real Cloudflare token is a long
// base64 blob, so none of these can collide with one.
func isDisabledValue(v string) bool {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "off", "none", "false", "0", "disabled":
		return true
	}
	return false
}

// applyDefaults fills in safe fallbacks for fields that the packaged flavors
// rely on. Bind to all interfaces by default so a container is reachable from
// the host; single-PC installs override this to 127.0.0.1.
func applyDefaults(c *Config) {
	if c.Server.Host == "" {
		c.Server.Host = "0.0.0.0"
	}
	if c.Connector.Mode == "" {
		c.Connector.Mode = "tcp" // legacy raw-TCP path stays the default
	}
	if c.Backup.Directory == "" {
		c.Backup.Directory = "./backups"
	}
	if c.Events.Dir == "" {
		c.Events.Dir = "./event_data"
	}
	if c.Backup.PgToolsDir == "" {
		// os.UserCacheDir picks the right per-user cache root on each OS
		// (Windows: %LOCALAPPDATA%; Linux: $XDG_CACHE_HOME or ~/.cache;
		// macOS: ~/Library/Caches). Falls back to the backup directory if
		// the OS doesn't expose a cache root.
		if base, err := os.UserCacheDir(); err == nil {
			c.Backup.PgToolsDir = base + string(os.PathSeparator) + "justmart" + string(os.PathSeparator) + "pgtools"
		} else {
			c.Backup.PgToolsDir = c.Backup.Directory + string(os.PathSeparator) + "_pgtools"
		}
	}
	if c.Update.Repo == "" {
		c.Update.Repo = "wargasipil/justmart" // the GitHub repo releases are published to
	}
	if c.PhoneApp.Repo == "" {
		c.PhoneApp.Repo = "wargasipil/justmart_flutter" // the phone app's releases (app-vX.Y.Z)
	}
}

func MustLoad() *Config {
	c, err := Load("")
	if err != nil {
		panic(err)
	}
	return c
}
