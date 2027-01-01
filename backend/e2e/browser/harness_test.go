// Package browser holds Justmart's browser acceptance tests (the 🟫 e2e_test
// rows of docs/acceptances) on san_e2e: Go + chrome-headless-shell, no Node, no
// Playwright, no Vite dev server.
//
// Every test opens its own throwaway shop: the server's real object graph
// (server.InitApp, the same Wire graph and root mux the binary runs) on a fresh
// SQLite file in t.TempDir(), booted (bootstrap owner, seeds, report tables) and
// served on 127.0.0.1:<free port>, with the built SPA read from disk by the
// app's own web handler (web.HandlerFS). Nothing here reads config.yaml or
// touches a dev database.
//
// The SPA must be built first (cd frontend && npx vite build). A build older
// than its source is refused, so a test never passes against yesterday's UI;
// `make acceptance` rebuilds it when needed.
//
// Two builds live side by side: the old SPA (frontend/dist, JUSTMART_E2E_DIST
// overrides it) and frontend_v2 (frontend_v2/dist, JUSTMART_E2E_DIST_V2). A test
// picks one per shop: NewShop(t) serves the old one, NewShop(t, V2()) the new
// one, so one `go test` run covers both. Each build is checked once, the first
// time a test asks for it, so a run of old-SPA tests never needs a v2 build.
package browser

import (
	"context"
	"fmt"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"
	gormlogger "gorm.io/gorm/logger"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	"github.com/justmart/backend/gen/backup_iface/v1/backupifacev1connect"
	"github.com/justmart/backend/gen/customer_iface/v1/customerifacev1connect"
	"github.com/justmart/backend/gen/finance_iface/v1/financeifacev1connect"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/gen/inventory_iface/v1/inventoryifacev1connect"
	"github.com/justmart/backend/gen/pos_iface/v1/posifacev1connect"
	"github.com/justmart/backend/gen/prescription_iface/v1/prescriptionifacev1connect"
	"github.com/justmart/backend/gen/purchasing_iface/v1/purchasingifacev1connect"
	"github.com/justmart/backend/gen/settings_iface/v1/settingsifacev1connect"
	"github.com/justmart/backend/gen/stocktake_iface/v1/stocktakeifacev1connect"
	userv1 "github.com/justmart/backend/gen/user_iface/v1"
	"github.com/justmart/backend/gen/user_iface/v1/userifacev1connect"
	warehousev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
	"github.com/justmart/backend/gen/warehouse_iface/v1/warehouseifacev1connect"
	"github.com/justmart/backend/internal/server"
	settingssvc "github.com/justmart/backend/internal/service/settings"
	"github.com/justmart/backend/internal/web"
)

// ownerEmail / ownerPassword are the bootstrap owner of every test shop.
const (
	ownerEmail    = "owner@acceptance.local"
	ownerPassword = "acceptance-owner-1"
	userPassword  = "Test1234!"
)

// spaBuild is one SPA build, checked (exists, not older than its source) the
// first time a test asks for it.
type spaBuild struct {
	env, def string   // env var naming it, default path (both relative to the repo root)
	extra    []string // more source dirs the bundle includes (repo-relative)
	hint     string   // how to build it, when not `npx vite build`
	index    string   // the file that proves a build, relative to the dist dir ("" = index.html)
	once     sync.Once
	dir      string
	err      error
}

var (
	// buildV1 is the old SPA (frontend/).
	buildV1 = &spaBuild{env: "JUSTMART_E2E_DIST", def: filepath.Join("frontend", "dist")}
	// buildV2 is frontend_v2. Its bundle also compiles the old frontend's
	// generated clients (the @gen alias) and its translations (locales/).
	buildV2 = &spaBuild{env: "JUSTMART_E2E_DIST_V2", def: filepath.Join("frontend_v2", "dist"),
		extra: []string{filepath.Join("frontend", "src", "gen"), filepath.Join("frontend", "src", "locales")}}
	// buildLama is the old frontend as a release ships it: built with base
	// /lama/ (npm run build:lama -> frontend/dist-lama) and served under /lama.
	buildLama = &spaBuild{env: "JUSTMART_E2E_DIST_LAMA", def: filepath.Join("frontend", "dist-lama"),
		hint: "cd frontend && npm run build:lama"}
	// buildManual is the user manual (user_manual/dist: apotek/ + toko/), served
	// at /manual. It reads the app's glossary from frontend/src/locales and its
	// content model from user_manual/scripts.
	buildManual = &spaBuild{env: "JUSTMART_E2E_DIST_MANUAL", def: filepath.Join("user_manual", "dist"),
		index: filepath.Join("toko", "index.html"),
		extra: []string{filepath.Join("user_manual", "scripts"), filepath.Join("frontend", "src", "locales")},
		hint:  "cd user_manual && npm run build"}
)

// path returns the build's directory or fails t with how to build it.
func (b *spaBuild) path(t *testing.T) string {
	t.Helper()
	b.once.Do(func() { b.dir, b.err = spaDist(b) })
	if b.err != nil {
		t.Fatal(b.err)
	}
	return b.dir
}

// allowConsole are console errors a page may log without failing its test, the
// same known upstream noise the Playwright fixture (tests/e2e/_helpers.ts)
// tolerates.
var allowConsole = []string{
	"Your focus-trap needs to have at least one focusable element",
	"React Router Future Flag Warning",
	"401 (Unauthorized)",
	"412 (Precondition Failed)",
	"429 (Too Many Requests)",
}

func TestMain(m *testing.M) {
	// The shops below are configured in code only. Environment overrides that
	// config.Load applies (make test-e2e-sqlite exports JUSTMART_DB_*, a shell may
	// hold others) must not point a test shop at someone else's database.
	for _, kv := range os.Environ() {
		if k, _, _ := strings.Cut(kv, "="); strings.HasPrefix(k, "JUSTMART_") && !strings.HasPrefix(k, "JUSTMART_E2E_DIST") {
			_ = os.Unsetenv(k)
		}
	}
	_ = os.Setenv("JUSTMART_CLOUDFLARE_TUNNEL_TOKEN", "off") // never a public tunnel
	// Updates stay off through each shop's config.yaml (update.disabled: true);
	// only a shop given UpdateServer turns them on, against a fake GitHub.
	// The server logs every request at Info; a test only needs warnings.
	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelWarn})))
	// GORM's default logger prints every "record not found" of a settings read.
	gormlogger.Default = gormlogger.Default.LogMode(gormlogger.Silent)

	// Three pages at a time: each Justmart page is 100-250 MB in the browser,
	// and every test also runs its own server. SAN_E2E_MAX_WORKERS /
	// SAN_E2E_TIMEOUT override these defaults.
	opts := san_e2e.Options{}
	if os.Getenv("SAN_E2E_MAX_WORKERS") == "" {
		opts.MaxWorkers = 3
	}
	if os.Getenv("SAN_E2E_TIMEOUT") == "" {
		opts.Timeout = 15 * time.Second
	}
	os.Exit(san_e2e.Main(m, opts))
}

// repoRoot is the Justmart checkout, found from this file's location.
func repoRoot() string {
	_, file, _, _ := runtime.Caller(0)
	return filepath.Clean(filepath.Join(filepath.Dir(file), "..", "..", ".."))
}

// spaDist returns the SPA build to serve, refusing one that is missing or older
// than its source (src/, public/, index.html, the vite/ts/package config).
func spaDist(b *spaBuild) (string, error) {
	root := repoRoot()
	rel := os.Getenv(b.env)
	if rel == "" {
		rel = b.def
	}
	dist := rel
	if !filepath.IsAbs(dist) {
		dist = filepath.Join(root, rel)
	}
	app := filepath.Dir(dist) // frontend/ for frontend/dist
	hint := fmt.Sprintf("build it first: cd %s && npx vite build (make acceptance does this for you)", filepath.Base(app))
	if b.hint != "" {
		hint = "build it first: " + b.hint + " (make acceptance does this for you)"
	}
	index := "index.html"
	if b.index != "" {
		index = b.index
	}
	built, err := os.Stat(filepath.Join(dist, index))
	if err != nil {
		return "", fmt.Errorf("no SPA build at %s: %s", dist, hint)
	}
	newest, newestPath := time.Time{}, ""
	consider := func(p string, info fs.FileInfo) {
		if info.ModTime().After(newest) {
			newest, newestPath = info.ModTime(), p
		}
	}
	for _, name := range []string{"index.html", "vite.config.ts", "package.json", "package-lock.json", "tsconfig.json"} {
		if info, err := os.Stat(filepath.Join(app, name)); err == nil {
			consider(filepath.Join(app, name), info)
		}
	}
	dirs := []string{filepath.Join(app, "src"), filepath.Join(app, "public")}
	for _, x := range b.extra {
		dirs = append(dirs, filepath.Join(root, x))
	}
	for _, sub := range dirs {
		_ = filepath.WalkDir(sub, func(p string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return nil
			}
			n := d.Name()
			// Stories and unit tests are not part of the bundle.
			if strings.Contains(n, ".stories.") || strings.Contains(n, ".test.") {
				return nil
			}
			if info, ierr := d.Info(); ierr == nil {
				consider(p, info)
			}
			return nil
		})
	}
	if newest.After(built.ModTime()) {
		return "", fmt.Errorf("the SPA build %s (%s) is older than its source %s (%s): %s",
			dist, built.ModTime().Format(time.DateTime), newestPath, newest.Format(time.DateTime), hint)
	}
	return dist, nil
}

var seq atomic.Int64

// marker is a short unique suffix for names and codes seeded by one test.
func marker() string {
	return fmt.Sprintf("%d%02d", time.Now().UnixMilli()%1_000_000_000, seq.Add(1)%100)
}

// Tokens is a signed-in session.
type Tokens struct{ Access, Refresh string }

// ShopOption configures NewShop.
type ShopOption func(*shopConfig)

type shopConfig struct {
	build    *spaBuild
	business string
	// legacy is the /lama build and legacyUI the shop's web.legacy_ui (nil =
	// key left out of config.yaml, as in a v1.x shop); set by Shipped.
	legacy   *spaBuild
	legacyUI *bool
	// manual serves the user manual at /manual (set by WithManual).
	manual *spaBuild
	// printerAddr turns printing on to a raw-TCP printer at this address
	// (a test's own 127.0.0.1 listener); set by NetworkPrinter.
	printerAddr string
	// connectorMode runs printing through print connectors (connector.mode:
	// connector); a test registers fake ones (see startConnector).
	connectorMode bool
	// updateBase points the release check (update.api_base / web_base) at a
	// test's fake GitHub and turns updates on; set by UpdateServer.
	updateBase string
	// version is the build version the shop reports ("e2e" unless Version).
	version string
}

// UpdateServer turns the update check on and points both the GitHub API and
// the github.com fallback at base (a test's fake GitHub, repo owner/name).
func UpdateServer(base string) ShopOption { return func(c *shopConfig) { c.updateBase = base } }

// Version sets the build version the shop runs as (default "e2e", which never
// sees an update as newer).
func Version(v string) ShopOption { return func(c *shopConfig) { c.version = v } }

// ConnectorMode prints through print connectors (connector.mode: connector):
// the test dials its own fake connectors to receive the jobs.
func ConnectorMode() ShopOption { return func(c *shopConfig) { c.connectorMode = true } }

// NetworkPrinter points the shop's receipt printer (printer.enabled, raw TCP)
// at addr, a listener the test reads the printed bytes from.
func NetworkPrinter(addr string) ShopOption { return func(c *shopConfig) { c.printerAddr = addr } }

// V2 serves frontend_v2 instead of the old SPA. Its pages open in Indonesian
// (the acceptance rows name its screens in the shop's words).
func V2() ShopOption { return func(c *shopConfig) { c.build = buildV2 } }

// Shipped serves the web UI as a release binary does: frontend_v2 at "/" and
// the old screens (frontend/dist-lama) at /lama, with web.legacy_ui set to
// legacyUI (nil = the key left out). Pages open in Indonesian, like V2.
func Shipped(legacyUI *bool) ShopOption {
	return func(c *shopConfig) { c.build, c.legacy, c.legacyUI = buildV2, buildLama, legacyUI }
}

// WithManual serves the user manual (user_manual/dist) at /manual, as a
// release binary does.
func WithManual() ShopOption { return func(c *shopConfig) { c.manual = buildManual } }

// Business sets the shop's business pack (config business.type): "retail"
// (the default) or "pharmacy". The type is fixed for the shop's life, as in a
// real one: it changes only by editing config.yaml and restarting.
func Business(t string) ShopOption { return func(c *shopConfig) { c.business = t } }

// Shop is one throwaway Justmart: the real server graph on a fresh SQLite file,
// serving the built SPA and /api on URL.
type Shop struct {
	URL string
	// Lang is the UI language pages open in: "en" for the old SPA (every
	// literal in its tests is English), "id" for frontend_v2.
	Lang string
	// DBPath is the shop's SQLite file, for the rare test that must set up a
	// past no RPC can write (e.g. a transfer made weeks ago).
	DBPath string
	// Business is the shop's business pack (config business.type).
	Business string
	Owner    Tokens
	// MainWarehouse is the migration-seeded default warehouse, the owner's
	// default membership (what the Playwright setup stores as the active one).
	MainWarehouse string
	// As is the shop's API as the owner, for seeding and checks.
	As *Clients
	// Settings is the shop's SettingsService, for the rare test that stands
	// in the server PC's network (Pengaturan ▸ Aplikasi HP).
	Settings *settingssvc.SettingsService
	// PhoneAppDir is the shop's phone-app folder (config phone_app.dir, card
	// JMF17): an APK put here is offered and served at /app/justmart.apk.
	PhoneAppDir string
}

// NewShop boots a shop for t and stops it when t ends.
func NewShop(t *testing.T, opts ...ShopOption) *Shop {
	t.Helper()
	sc := shopConfig{build: buildV1, business: "retail"}
	for _, o := range opts {
		o(&sc)
	}
	distDir := sc.build.path(t)
	dir := t.TempDir()
	cfgPath := filepath.Join(dir, "config.yaml")
	yaml := func(p string) string { return fmt.Sprintf("%q", filepath.ToSlash(p)) }
	printerCfg := []string{"printer:", "  enabled: false"}
	if sc.printerAddr != "" {
		printerCfg = []string{"printer:", "  enabled: true", "  address: " + sc.printerAddr, "  timeout: 5s"}
	}
	connectorCfg := "  mode: tcp"
	if sc.connectorMode {
		connectorCfg = "  mode: connector"
	}
	updateCfg := []string{"update:", "  disabled: true"}
	if sc.updateBase != "" {
		updateCfg = []string{"update:", "  disabled: false", "  repo: owner/name",
			"  api_base: " + sc.updateBase, "  web_base: " + sc.updateBase,
			// Perbarui sekarang stages into the shop's own folder, never
			// next to the test binary.
			"  stage_dir: " + yaml(filepath.Join(dir, "stage"))}
	}
	version := sc.version
	if version == "" {
		version = "e2e"
	}
	cfg := strings.Join([]string{
		"# Written by backend/e2e/browser: a throwaway test shop, never a real one.",
		`cloudflare_tunnel_token: ""`,
		"server:", "  host: 127.0.0.1", "  port: 0",
		"database:", "  driver: sqlite", "  path: " + yaml(filepath.Join(dir, "justmart.db")), "  auto_migrate: true",
		"auth:", fmt.Sprintf("  jwt_secret: e2e-%d-%s", time.Now().UnixNano(), marker()),
		"  access_token_ttl: 1h", "  refresh_token_ttl: 720h",
		"bootstrap:", "  owner_email: " + ownerEmail, "  owner_password: " + ownerPassword,
		strings.Join(printerCfg, "\n"),
		"connector:", connectorCfg,
		"backup:", "  directory: " + yaml(filepath.Join(dir, "backups")),
		"events:", "  dir: " + yaml(filepath.Join(dir, "events")),
		strings.Join(updateCfg, "\n"),
		// The phone app's APK copies (card JMF17): the shop's own folder,
		// never one next to the test binary.
		"phone_app:", "  dir: " + yaml(filepath.Join(dir, "app")),
		"business:", "  type: " + sc.business, "",
	}, "\n")
	if sc.legacyUI != nil {
		cfg += fmt.Sprintf("web:\n  legacy_ui: %v\n", *sc.legacyUI)
	}
	var legacy server.LegacySPAHandler
	if sc.legacy != nil {
		legacy = web.HandlerFS(os.DirFS(sc.legacy.path(t)))
	}
	var manual server.ManualFS
	if sc.manual != nil {
		manual = os.DirFS(sc.manual.path(t))
	}
	if err := os.WriteFile(cfgPath, []byte(cfg), 0o600); err != nil {
		t.Fatal(err)
	}

	app, cleanup, err := server.InitApp(server.ConfigPath(cfgPath), server.BuildVersion(version), server.SPAHandler(web.HandlerFS(os.DirFS(distDir))), legacy, manual)
	if err != nil {
		t.Fatalf("init shop: %v", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	if err := app.Boot(ctx); err != nil {
		cancel()
		cleanup()
		t.Fatalf("boot shop: %v", err)
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		cancel()
		cleanup()
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() { done <- app.RunListener(ctx, ln) }()
	// Registered before NewPage's cleanups, so it runs after the pages closed.
	t.Cleanup(func() {
		cancel()
		select {
		case err := <-done:
			if err != nil {
				t.Errorf("shop stopped with: %v", err)
			}
		case <-time.After(30 * time.Second):
			t.Error("shop did not stop within 30s")
		}
		cleanup()
	})

	s := &Shop{URL: "http://" + ln.Addr().String(), Lang: "en", DBPath: filepath.Join(dir, "justmart.db"), Business: sc.business, Settings: app.Settings,
		PhoneAppDir: filepath.Join(dir, "app")}
	if sc.build == buildV2 {
		s.Lang = "id"
	}
	s.Owner = s.Login(t, ownerEmail, ownerPassword)
	s.As = s.Clients(s.Owner)
	s.MainWarehouse = s.DefaultWarehouse(t, s.Owner)
	return s
}

// Clients are typed Connect clients of the shop's API, signed in as one user.
type Clients struct {
	Auth       userifacev1connect.AuthServiceClient
	Users      userifacev1connect.UserServiceClient
	Warehouses warehouseifacev1connect.WarehouseServiceClient
	Products   inventoryifacev1connect.ProductServiceClient
	Batches    inventoryifacev1connect.BatchServiceClient
	Suppliers  inventoryifacev1connect.SupplierServiceClient
	Tiers      inventoryifacev1connect.ProductPriceTierServiceClient
	Discounts  inventoryifacev1connect.ProductDiscountServiceClient
	Sales      posifacev1connect.SaleServiceClient
	POs        purchasingifacev1connect.PurchaseOrderServiceClient

	Receipts      purchasingifacev1connect.PurchaseReceiptServiceClient
	Payments      purchasingifacev1connect.PurchasePaymentServiceClient
	Returns       purchasingifacev1connect.PurchaseReturnServiceClient
	Agreements    inventoryifacev1connect.PriceAgreementServiceClient
	Movements     inventoryifacev1connect.StockMovementServiceClient
	Finance       financeifacev1connect.FinanceServiceClient
	Statements    financeifacev1connect.FinancialStatementServiceClient
	Customers     customerifacev1connect.CustomerServiceClient
	Prescriptions prescriptionifacev1connect.PrescriptionServiceClient
	Settings      settingsifacev1connect.SettingsServiceClient
	Transfers     warehouseifacev1connect.StockTransferServiceClient
	TransferReqs  warehouseifacev1connect.TransferRequestServiceClient
	Stocktakes    stocktakeifacev1connect.StocktakeServiceClient
	Backups       backupifacev1connect.BackupServiceClient
	Shifts        posifacev1connect.ShiftServiceClient
}

// Clients returns API clients that send tok (empty = signed out).
func (s *Shop) Clients(tok Tokens) *Clients {
	api := s.URL + "/api"
	hc := http.DefaultClient
	opt := connect.WithInterceptors(bearer(tok.Access))
	return &Clients{
		Auth:       userifacev1connect.NewAuthServiceClient(hc, api, opt),
		Users:      userifacev1connect.NewUserServiceClient(hc, api, opt),
		Warehouses: warehouseifacev1connect.NewWarehouseServiceClient(hc, api, opt),
		Products:   inventoryifacev1connect.NewProductServiceClient(hc, api, opt),
		Batches:    inventoryifacev1connect.NewBatchServiceClient(hc, api, opt),
		Suppliers:  inventoryifacev1connect.NewSupplierServiceClient(hc, api, opt),
		Tiers:      inventoryifacev1connect.NewProductPriceTierServiceClient(hc, api, opt),
		Discounts:  inventoryifacev1connect.NewProductDiscountServiceClient(hc, api, opt),
		Sales:      posifacev1connect.NewSaleServiceClient(hc, api, opt),
		POs:        purchasingifacev1connect.NewPurchaseOrderServiceClient(hc, api, opt),

		Receipts:      purchasingifacev1connect.NewPurchaseReceiptServiceClient(hc, api, opt),
		Payments:      purchasingifacev1connect.NewPurchasePaymentServiceClient(hc, api, opt),
		Returns:       purchasingifacev1connect.NewPurchaseReturnServiceClient(hc, api, opt),
		Agreements:    inventoryifacev1connect.NewPriceAgreementServiceClient(hc, api, opt),
		Movements:     inventoryifacev1connect.NewStockMovementServiceClient(hc, api, opt),
		Finance:       financeifacev1connect.NewFinanceServiceClient(hc, api, opt),
		Statements:    financeifacev1connect.NewFinancialStatementServiceClient(hc, api, opt),
		Customers:     customerifacev1connect.NewCustomerServiceClient(hc, api, opt),
		Prescriptions: prescriptionifacev1connect.NewPrescriptionServiceClient(hc, api, opt),
		Settings:      settingsifacev1connect.NewSettingsServiceClient(hc, api, opt),
		Transfers:     warehouseifacev1connect.NewStockTransferServiceClient(hc, api, opt),
		TransferReqs:  warehouseifacev1connect.NewTransferRequestServiceClient(hc, api, opt),
		Stocktakes:    stocktakeifacev1connect.NewStocktakeServiceClient(hc, api, opt),
		Backups:       backupifacev1connect.NewBackupServiceClient(hc, api, opt),
		Shifts:        posifacev1connect.NewShiftServiceClient(hc, api, opt),
	}
}

func bearer(token string) connect.UnaryInterceptorFunc {
	return func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
			if token != "" {
				req.Header().Set("Authorization", "Bearer "+token)
			}
			return next(ctx, req)
		}
	}
}

// rpcResult is an RPC's two results, so a call can be checked inline:
// rpc(client.X(ctx, req)).Must(t, "X").
type rpcResult[T any] struct {
	res *connect.Response[T]
	err error
}

func rpc[T any](res *connect.Response[T], err error) rpcResult[T] { return rpcResult[T]{res, err} }

// Must fails t with the RPC name when the call failed and returns the message.
func (r rpcResult[T]) Must(t *testing.T, what string) *T {
	t.Helper()
	if r.err != nil {
		t.Fatalf("%s: %v", what, r.err)
	}
	return r.res.Msg
}

// Login signs in over the API (the login form has its own test).
func (s *Shop) Login(t *testing.T, email, password string) Tokens {
	t.Helper()
	r := rpc(s.Clients(Tokens{}).Auth.Login(context.Background(),
		connect.NewRequest(&userv1.LoginRequest{Email: email, Password: password}))).Must(t, "Login "+email)
	return Tokens{Access: r.GetAccessToken(), Refresh: r.GetRefreshToken()}
}

// DefaultWarehouse is the user's default warehouse membership.
func (s *Shop) DefaultWarehouse(t *testing.T, tok Tokens) string {
	t.Helper()
	r := rpc(s.Clients(tok).Warehouses.ListUserWarehouses(context.Background(),
		connect.NewRequest(&warehousev1.ListUserWarehousesRequest{Limit: 1000}))).Must(t, "ListUserWarehouses")
	for _, m := range r.GetMemberships() {
		if m.GetIsDefault() {
			return m.GetWarehouseId()
		}
	}
	t.Fatal("the user has no default warehouse")
	return ""
}

// PageOption configures one page of Shop.Page.
type PageOption func(*san_e2e.PageOptions)

// Phone opens the page at 390 x 844 (touch, mobile viewport).
func Phone() PageOption { return func(o *san_e2e.PageOptions) { o.Viewport = san_e2e.Phone } }

// Storage adds localStorage entries (e.g. a saved printer).
func Storage(kv map[string]string) PageOption {
	return func(o *san_e2e.PageOptions) {
		for k, v := range kv {
			o.LocalStorage[k] = v
		}
	}
}

// AllowConsole lets the page log these console errors too (e.g. a 503 from
// a print to a connector that is offline, which the test provokes).
func AllowConsole(msgs ...string) PageOption {
	return func(o *san_e2e.PageOptions) {
		o.AllowConsole = append(append([]string(nil), o.AllowConsole...), msgs...)
	}
}

// Page opens the SPA signed in as tok with warehouseID active, in the shop's
// language (Shop.Lang), at 1280 x 720 unless Phone is given. A console error
// fails the test, as in the Playwright suite.
func (s *Shop) Page(t *testing.T, tok Tokens, warehouseID string, opts ...PageOption) *san_e2e.Page {
	t.Helper()
	po := san_e2e.PageOptions{
		BaseURL: s.URL,
		LocalStorage: map[string]string{
			"justmart_access_token":  tok.Access,
			"justmart_refresh_token": tok.Refresh,
			"justmart_warehouse_id":  warehouseID,
			"justmart_lang":          s.Lang,
		},
		FailOnConsoleError: true,
		AllowConsole:       allowConsole,
	}
	for _, o := range opts {
		o(&po)
	}
	return san_e2e.NewPage(t, po)
}

// OwnerPage is Page as the bootstrap owner in the MAIN warehouse.
func (s *Shop) OwnerPage(t *testing.T, opts ...PageOption) *san_e2e.Page {
	t.Helper()
	return s.Page(t, s.Owner, s.MainWarehouse, opts...)
}

// Warehouse is a warehouse seeded by a test.
type Warehouse struct{ ID, Code, Name string }

// Warehouse creates a warehouse.
func (s *Shop) Warehouse(t *testing.T, code, name string) Warehouse {
	t.Helper()
	r := rpc(s.As.Warehouses.CreateWarehouse(context.Background(),
		connect.NewRequest(&warehousev1.CreateWarehouseRequest{Code: code, Name: name}))).Must(t, "CreateWarehouse")
	return Warehouse{ID: r.GetWarehouse().GetId(), Code: code, Name: name}
}

// User is a user seeded by a test.
type User struct{ ID, Email, Password string }

// User creates a user with role and grants it the given warehouses (a new user
// also gets the default MAIN warehouse).
func (s *Shop) User(t *testing.T, role authv1.Role, name string, warehouses ...Warehouse) User {
	t.Helper()
	email := fmt.Sprintf("u%s@e2e.local", marker())
	r := rpc(s.As.Users.CreateUser(context.Background(), connect.NewRequest(&userv1.CreateUserRequest{
		Email: email, Name: name, Password: userPassword, Role: role,
	}))).Must(t, "CreateUser")
	id := r.GetUser().GetId()
	for _, w := range warehouses {
		rpc(s.As.Warehouses.GrantWarehouseAccess(context.Background(),
			connect.NewRequest(&warehousev1.GrantWarehouseAccessRequest{UserId: id, WarehouseId: w.ID}))).Must(t, "GrantWarehouseAccess")
	}
	return User{ID: id, Email: email, Password: userPassword}
}

// Product creates a catalog product. units are the extra units beside the base
// one (e.g. strip ×10, box ×100).
func (s *Shop) Product(t *testing.T, sku, name, baseUnit string, price int64, units ...*inventoryv1.ProductUnitInput) *inventoryv1.Product {
	t.Helper()
	r := rpc(s.As.Products.CreateProduct(context.Background(), connect.NewRequest(&inventoryv1.CreateProductRequest{
		Sku: sku, Name: name, Unit: baseUnit, UnitPrice: price, Units: units,
	}))).Must(t, "CreateProduct")
	return r.GetProduct()
}

// Unit is an extra product unit that can be sold and bought.
func Unit(name string, factor, sellPrice int64) *inventoryv1.ProductUnitInput {
	return &inventoryv1.ProductUnitInput{Name: name, Factor: factor, SellPrice: sellPrice, Sellable: true, Purchasable: true}
}

// BaseUnitID is the id of p's base unit.
func BaseUnitID(t *testing.T, p *inventoryv1.Product) string {
	t.Helper()
	for _, u := range p.GetUnits() {
		if u.GetIsBase() {
			return u.GetId()
		}
	}
	t.Fatalf("product %s has no base unit", p.GetSku())
	return ""
}

// Stock puts qty base units of p on the shelf of the owner's active (MAIN)
// warehouse as one lot.
func (s *Shop) Stock(t *testing.T, p *inventoryv1.Product, batchNumber string, qty, cost int64) {
	t.Helper()
	rpc(s.As.Batches.CreateBatch(context.Background(), connect.NewRequest(&inventoryv1.CreateBatchRequest{
		ProductId: p.GetId(), BatchNumber: batchNumber, ExpiryDate: "2099-12-31", CostPrice: cost, InitialQuantity: qty,
	}))).Must(t, "CreateBatch")
}

// Supplier creates a supplier (pemasok).
func (s *Shop) Supplier(t *testing.T, code, name string) *inventoryv1.Supplier {
	t.Helper()
	r := rpc(s.As.Suppliers.CreateSupplier(context.Background(),
		connect.NewRequest(&inventoryv1.CreateSupplierRequest{Code: code, Name: name}))).Must(t, "CreateSupplier")
	return r.GetSupplier()
}

// GrosirTier adds a wholesale rung: minQty or more of p's base unit at price.
func (s *Shop) GrosirTier(t *testing.T, p *inventoryv1.Product, minQty int32, price int64) {
	t.Helper()
	rpc(s.As.Tiers.CreateProductPriceTier(context.Background(),
		connect.NewRequest(&inventoryv1.CreateProductPriceTierRequest{
			ProductId: p.GetId(), ProductUnitId: BaseUnitID(t, p), MinQty: minQty, Price: price,
		}))).Must(t, "CreateProductPriceTier")
}

// PercentDiscount adds an automatic product discount; basisPoints 1000 = 10%.
func (s *Shop) PercentDiscount(t *testing.T, p *inventoryv1.Product, basisPoints int64) {
	t.Helper()
	rpc(s.As.Discounts.CreateProductDiscount(context.Background(),
		connect.NewRequest(&inventoryv1.CreateProductDiscountRequest{
			ProductId: p.GetId(), DiscountType: "PERCENT", Value: basisPoints,
		}))).Must(t, "CreateProductDiscount")
}
