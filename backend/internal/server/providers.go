package server

import (
	"context"
	"fmt"
	"io/fs"
	"log/slog"
	"net/http"
	"time"

	"connectrpc.com/connect"
	"github.com/google/wire"
	"gorm.io/gorm"

	"github.com/justmart/backend/gen/backup_iface/v1/backupifacev1connect"
	"github.com/justmart/backend/gen/branch_iface/v1/branchifacev1connect"
	"github.com/justmart/backend/gen/connector_iface/v1/connectorifacev1connect"
	"github.com/justmart/backend/gen/customer_iface/v1/customerifacev1connect"
	"github.com/justmart/backend/gen/finance_iface/v1/financeifacev1connect"
	"github.com/justmart/backend/gen/health_iface/v1/healthifacev1connect"
	"github.com/justmart/backend/gen/inventory_iface/v1/inventoryifacev1connect"
	"github.com/justmart/backend/gen/pos_iface/v1/posifacev1connect"
	"github.com/justmart/backend/gen/prescription_iface/v1/prescriptionifacev1connect"
	"github.com/justmart/backend/gen/purchasing_iface/v1/purchasingifacev1connect"
	"github.com/justmart/backend/gen/settings_iface/v1/settingsifacev1connect"
	"github.com/justmart/backend/gen/stocktake_iface/v1/stocktakeifacev1connect"
	"github.com/justmart/backend/gen/unit_iface/v1/unitifacev1connect"
	"github.com/justmart/backend/gen/user_iface/v1/userifacev1connect"
	"github.com/justmart/backend/gen/warehouse_iface/v1/warehouseifacev1connect"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/business"
	"github.com/justmart/backend/internal/config"
	"github.com/justmart/backend/internal/db"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/maintenance"
	authsvc "github.com/justmart/backend/internal/service/auth"
	"github.com/justmart/backend/internal/service/backup"
	"github.com/justmart/backend/internal/service/batch"
	"github.com/justmart/backend/internal/service/branch"
	"github.com/justmart/backend/internal/service/category"
	channelsvc "github.com/justmart/backend/internal/service/channel"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/connector"
	"github.com/justmart/backend/internal/service/customer"
	"github.com/justmart/backend/internal/service/finance"
	"github.com/justmart/backend/internal/service/health"
	kitchensvc "github.com/justmart/backend/internal/service/kitchen"
	"github.com/justmart/backend/internal/service/manufacturer"
	"github.com/justmart/backend/internal/service/modifier"
	"github.com/justmart/backend/internal/service/prescription"
	"github.com/justmart/backend/internal/service/priceagreement"
	"github.com/justmart/backend/internal/service/product"
	"github.com/justmart/backend/internal/service/productdiscount"
	"github.com/justmart/backend/internal/service/productpricetier"
	"github.com/justmart/backend/internal/service/purchasing"
	"github.com/justmart/backend/internal/service/recipe"
	"github.com/justmart/backend/internal/service/restoreport"
	"github.com/justmart/backend/internal/service/sale"
	"github.com/justmart/backend/internal/service/settings"
	"github.com/justmart/backend/internal/service/shift"
	"github.com/justmart/backend/internal/service/statement"
	"github.com/justmart/backend/internal/service/stock"
	"github.com/justmart/backend/internal/service/stocktake"
	"github.com/justmart/backend/internal/service/supplier"
	"github.com/justmart/backend/internal/service/table"
	"github.com/justmart/backend/internal/service/transfer"
	"github.com/justmart/backend/internal/service/unit"
	"github.com/justmart/backend/internal/service/user"
	"github.com/justmart/backend/internal/service/warehouse"
	"github.com/justmart/backend/internal/upgrade"
	"github.com/justmart/backend/internal/web"
	cloudflaretunnel "github.com/justmart/backend/pkgs/cloudflare_tunnel"
)

// ConfigPath is the --config flag value, as its own type so Wire can tell it
// apart from every other string in the graph. Empty => $JUSTMART_CONFIG, else
// ./config.yaml (see config.Load).
type ConfigPath string

// BuildVersion is main.version (link-time stamped), as its own type for Wire.
type BuildVersion string

// SPAHandler serves the web UI at "/". The binary passes web.Handler() (the
// SPA embedded at build time); the browser e2e harness (backend/e2e/browser)
// passes web.HandlerFS over a vite build on disk, so its tests run this same
// root mux without re-embedding the bundle.
type SPAHandler http.Handler

// LegacySPAHandler serves the old screens under /lama (web.Site), the
// emergency fallback config web.legacy_ui switches. The binary passes
// web.LegacyHandler() (nil when it was built without them); the e2e harness
// passes web.HandlerFS over frontend/dist-lama, or nil.
type LegacySPAHandler http.Handler

// ManualFS is the user manual's builds (apotek/ + toko/, see web.Manual),
// served under /manual. The binary passes web.ManualFS() (nil when built
// without it); the e2e harness passes os.DirFS over user_manual/dist, or nil.
type ManualFS fs.FS

// Handlers aggregates every ConnectRPC service implementation. Wire fills it
// with wire.Struct(new(Handlers), "*"), so adding a service is: add a field
// here, add its constructor to serviceSet, register it in provideRootHandler.
type Handlers struct {
	Auth              *authsvc.AuthService
	Backups           *backup.Backups
	Batches           *batch.BatchService
	Branches          *branch.BranchService
	Connectors        *connector.ConnectorService
	Customers         *customer.CustomerService
	Finance           *finance.FinanceService
	FinanceAnalytics  *finance.FinanceAnalytic
	Statements        *statement.Service
	Health            *health.HealthService
	PriceAgreements   *priceagreement.PriceAgreementService
	Prescriptions     *prescription.PrescriptionService
	ProductDiscounts  *productdiscount.ProductDiscountService
	ProductPriceTiers *productpricetier.ProductPriceTierService
	Products          *product.ProductService
	PurchaseOrders    *purchasing.PurchaseOrders
	PurchasePayments  *purchasing.PurchasePayments
	PurchaseReceipts  *purchasing.PurchaseReceipts
	PurchaseReturns   *purchasing.PurchaseReturns
	Sales             *sale.SaleService
	SaleAnalytics     *sale.SaleAnalytic
	Settings          *settings.SettingsService
	Stock             *stock.StockService
	StockAnalytics    *stock.StockAnalytic
	Stocktakes        *stocktake.StocktakeService
	Suppliers         *supplier.SupplierService
	Manufacturers     *manufacturer.ManufacturerService
	Categories        *category.CategoryService
	Recipes           *recipe.RecipeService
	Modifiers         *modifier.ModifierService
	Tables            *table.TableService
	Kitchen           *kitchensvc.KitchenService
	Channels          *channelsvc.ChannelService
	RestoReports      *restoreport.RestoReportService
	Shifts            *shift.ShiftService
	Transfers         *transfer.TransferService
	TransferRequests  *transfer.RequestService
	Units             *unit.UnitService
	Users             *user.UserService
	Warehouses        *warehouse.WarehouseService
}

// appSet is the whole object graph: config + DB + auth primitives + every
// service + the HTTP stack, assembled into an *App.
var appSet = wire.NewSet(
	infraSet,
	authSet,
	serviceSet,
	eventSet,
	httpSet,
	wire.Struct(new(App), "*"),
)

// infraSet: config file -> parsed config -> migrated DB pool, plus the optional
// Cloudflare tunnel.
var infraSet = wire.NewSet(
	provideConfig,
	provideDB,
	provideBusiness,
	provideTunnelToken,
	provideTunnelRunner,
)

// authSet: the JWT/refresh issuers, the declared-in-proto policy table, the
// login rate limiter, and the interceptor chain every handler is mounted with.
var authSet = wire.NewSet(
	provideIssuer,
	provideRefreshIssuer,
	provideAuthPolicy,
	provideLoginLimiter,
	provideInterceptors,
)

// serviceSet: one entry per ConnectRPC service implementation. Constructors
// that only need *gorm.DB are referenced directly; the three that need
// post-construction wiring (connector mode, printer, autoupdater) have a
// provide* wrapper below.
var serviceSet = wire.NewSet(
	authsvc.NewAuthService,
	provideBackupService,
	batch.NewBatchService,
	branch.NewBranchService,
	customer.NewCustomerService,
	finance.NewFinanceService,
	finance.NewFinanceAnalytic,
	statement.NewService,
	health.NewHealthService,
	prescription.NewPrescriptionService,
	priceagreement.NewPriceAgreementService,
	productdiscount.NewProductDiscountService,
	productpricetier.NewProductPriceTierService,
	purchasing.NewPurchaseOrderService,
	purchasing.NewPurchasePaymentService,
	purchasing.NewPurchaseReceiptService,
	purchasing.NewPurchaseReturnService,
	stock.NewStockService,
	stock.NewStockAnalytic,
	stocktake.NewStocktakeService,
	supplier.NewSupplierService,
	manufacturer.NewManufacturerService,
	category.NewCategoryService,
	recipe.NewRecipeService,
	modifier.NewModifierService,
	table.NewTableService,
	channelsvc.NewChannelService,
	restoreport.NewRestoReportService,
	shift.NewShiftService,
	transfer.NewTransferService,
	transfer.NewRequestService,
	unit.NewUnitService,
	provideUserService,
	warehouse.NewWarehouseService,
	provideConnectorService,
	provideProductService,
	provideSaleService,
	provideKitchenService,
	sale.NewSaleAnalytic,
	provideSettingsService,
	wire.Struct(new(Handlers), "*"),
)

// eventSet: the in-process event bus (internal/events). The registry collects
// every subscriber's handlers (today Keuangan's); the bus opens the embedded
// san_message broker under events.dir. App.Run starts its relay + consumers.
var eventSet = wire.NewSet(
	provideEventRegistry,
	provideEventBus,
)

// httpSet: the root mux (Connect API under /api + /healthz + embedded SPA) and
// the http.Server it is served on.
var httpSet = wire.NewSet(
	provideGate,
	provideRootHandler,
	provideHTTPServer,
)

func provideConfig(path ConfigPath) (*config.Config, error) {
	cfg, err := config.Load(string(path))
	if err != nil {
		return nil, fmt.Errorf("load config: %w", err)
	}
	return cfg, nil
}

// provideDB opens the connection pool and hands back a DB whose schema is ready
// to use. Auto-migrate on boot is OFF by default — opt in with
// `auto_migrate: true` (the turnkey Docker / Windows configs do, so a freshly
// deployed binary still brings its own schema up to date). Otherwise migrate
// explicitly via `cmd/server migrate up`. The cleanup closes the pool on
// shutdown.
//
// The auto-migrate is the SAFE upgrade (internal/upgrade): a database made by
// an older release is backed up first, and put back when a migration fails or
// an earlier upgrade was cut off. Its *upgrade.Error carries the exit code
// main stops with (3 = not applied, data as before; 4 = restore failed).
func provideDB(cfg *config.Config, version BuildVersion) (*gorm.DB, func(), error) {
	gormDB, err := db.Open(cfg)
	if err != nil {
		return nil, nil, fmt.Errorf("open db: %w", err)
	}
	sqlDB, err := gormDB.DB()
	if err != nil {
		return nil, nil, fmt.Errorf("get sql.DB: %w", err)
	}
	cleanup := func() { _ = sqlDB.Close() }

	if cfg.Database.ShouldAutoMigrate() {
		if err := upgrade.Run(context.Background(), gormDB, cfg, upgrade.Options{AppVersion: string(version)}); err != nil {
			cleanup()
			return nil, nil, fmt.Errorf("auto-migrate: %w", err)
		}
		slog.Info("migrations applied")
	}
	return gormDB, cleanup, nil
}

// provideBusiness decides the shop's business type from config.yaml
// (business.type) and binds it to the DB, so every handler reads the same
// answer. The second provider with a side effect after provideDB: an install
// that predates the key gets the type its database stored written into the
// config file, once (internal/business.Resolve). A restaurant type fails the
// start with a clear message until that pack ships.
func provideBusiness(cfg *config.Config, gormDB *gorm.DB) (business.Type, error) {
	return business.Resolve(context.Background(), gormDB, cfg)
}

// tunnelToken is the Cloudflare token this process runs on, resolved once at
// boot. It is its own type so Wire can tell it apart from the other strings in
// the graph, and it is a single provider so the tunnel runner and the Settings
// panel cannot disagree about what is actually running.
type tunnelToken string

// provideTunnelToken resolves the token across the environment, the saved
// setting and config.yaml (see common.ResolveTunnel for the order). A read
// failure is logged and falls back to the config/env answer — the tunnel is a
// supporting process, so an unreadable settings row must not stop the shop.
func provideTunnelToken(cfg *config.Config, gormDB *gorm.DB) tunnelToken {
	state, err := common.ResolveTunnel(
		context.Background(), gormDB,
		cfg.CloudflareTunnelToken, cfg.CloudflareTunnelFromEnv, cfg.CloudflareTunnelDisabledByEnv,
	)
	if err != nil {
		slog.Warn("could not read the saved cloudflare tunnel token", "error", err)
	}
	if state.Token != "" {
		slog.Info("cloudflare tunnel configured", "source", string(state.Source))
	}
	return tunnelToken(state.Token)
}

// provideTunnelRunner returns the Cloudflare-tunnel starter, or nil when no
// token is configured (the default — no tunnel). App.Run starts it alongside
// the listener and cancels it on shutdown.
func provideTunnelRunner(token tunnelToken) TunnelRunner {
	if token == "" {
		return nil
	}
	return func(ctx context.Context) error {
		return cloudflaretunnel.RunCloudflareTunnel(ctx, string(token))
	}
}

func provideIssuer(cfg *config.Config, gormDB *gorm.DB) *auth.Issuer {
	issuer := &auth.Issuer{
		Secret: []byte(cfg.Auth.JWTSecret),
		TTL:    cfg.Auth.AccessTokenTTL,
	}
	// A restore from backup signs every session out by refusing access tokens
	// issued before it; the cut-off is stored so a restart keeps it.
	if nb, err := common.GetAuthNotBefore(context.Background(), gormDB); err != nil {
		slog.Warn("could not read the sign-out cut-off", "error", err)
	} else if !nb.IsZero() {
		issuer.SetNotBefore(nb)
	}
	// Users whose sessions were ended (deactivated, password changed; card
	// BF2) stay signed out across a restart.
	if err := auth.RestoreUserCuts(context.Background(), gormDB, issuer); err != nil {
		slog.Warn("could not restore the per-user sign-out cut-offs", "error", err)
	}
	return issuer
}

// provideUserService wires the access-token issuer into the user service, so
// deactivating a user or changing a password ends their sessions at once.
func provideUserService(gormDB *gorm.DB, issuer *auth.Issuer) *user.UserService {
	svc := user.NewUserService(gormDB)
	svc.SetIssuer(issuer)
	return svc
}

// provideGate is the maintenance switch a restore closes: while closed every
// /api request except the restore itself, its public status poll, health and
// the print connector is refused with "maintenance.restoring".
func provideGate() *maintenance.Gate {
	return maintenance.NewGate(maintenance.DefaultExempt...)
}

// provideBackupService wires the backup service to the gate and the issuer it
// needs for a restore.
func provideBackupService(gormDB *gorm.DB, cfg *config.Config, gate *maintenance.Gate, issuer *auth.Issuer, version BuildVersion) *backup.Backups {
	svc := backup.NewBackupService(gormDB, cfg)
	svc.SetAppVersion(string(version))
	svc.SetRuntime(gate, issuer)
	return svc
}

func provideRefreshIssuer(cfg *config.Config, gormDB *gorm.DB) *auth.RefreshIssuer {
	return &auth.RefreshIssuer{
		DB:  gormDB,
		TTL: cfg.Auth.RefreshTokenTTL,
	}
}

// provideAuthPolicy walks protoregistry once at boot and returns the
// procedure -> policy table declared by the proto options.
func provideAuthPolicy() map[string]auth.Policy {
	policy := auth.BuildPolicy()
	slog.Info("auth policy built", "procedures", len(policy))
	return policy
}

func provideLoginLimiter() *auth.LoginLimiter {
	return auth.NewLoginLimiter(5, 60*time.Second)
}

// provideInterceptors is the single auth gate, the business pack gate (another
// pack's APIs are refused, internal/business) + the audit log, applied to every
// handler. A role the pack does not have acts as its alias (a leftover
// APOTEKER outside a pharmacy = CASHIER).
//
// The error gate (internal/errs, "no verbose errors") sits twice: outermost,
// so the auth interceptor's own refusals are covered, and right inside it,
// where the caller is known for the log line. See docs/errors.md.
func provideInterceptors(issuer *auth.Issuer, policy map[string]auth.Policy, gormDB *gorm.DB, bt business.Type) connect.HandlerOption {
	return connect.WithInterceptors(
		errs.NewInterceptor(),
		auth.NewInterceptor(issuer, policy, auth.WithRoleAliases(business.RoleAliases(bt))),
		errs.NewInterceptor(),
		business.NewGate(bt),
		auth.NewAuditInterceptor(gormDB),
	)
}

// provideConnectorService builds the print-connector registry. The Connect
// stream is public + unauthenticated and the auth interceptor is unary-only, so
// only accept connectors when we actually print through them. On an
// internet-facing deploy (Fly) this keeps the stream shut.
func provideConnectorService(cfg *config.Config) *connector.ConnectorService {
	return connector.NewConnectorService(cfg.Connector.Mode == "connector")
}

// provideProductService wires the printer into the catalog so PrintProductLabel
// can reach the shop's label printer over the same connector/usb/tcp dispatch
// receipts use.
func provideProductService(gormDB *gorm.DB, cfg *config.Config, pusher *connector.ConnectorService) *product.ProductService {
	svc := product.NewProductService(gormDB)
	svc.SetPrinter(cfg.Printer, cfg.Connector, pusher)
	return svc
}

func provideSaleService(gormDB *gorm.DB, cfg *config.Config, pusher *connector.ConnectorService) *sale.SaleService {
	svc := sale.NewSaleService(gormDB, cfg.Printer)
	svc.SetConnector(cfg.Connector, pusher)
	return svc
}

// provideKitchenService builds Dapur (card R8): its ticket printer prints
// through the same connector/usb/tcp dispatch receipts use.
func provideKitchenService(gormDB *gorm.DB, cfg *config.Config, pusher *connector.ConnectorService) *kitchensvc.KitchenService {
	svc := kitchensvc.NewKitchenService(gormDB, cfg.Printer)
	svc.SetConnector(cfg.Connector, pusher)
	return svc
}

func provideSettingsService(
	gormDB *gorm.DB, cfg *config.Config, version BuildVersion, tunnel tunnelToken,
) *settings.SettingsService {
	svc := settings.NewSettingsService(gormDB)
	svc.SetConnectorMode(cfg.Connector.Mode)
	svc.SetUpdate(string(version), cfg.Update)
	svc.SetTunnel(
		string(tunnel), cfg.CloudflareTunnelToken,
		cfg.CloudflareTunnelFromEnv, cfg.CloudflareTunnelDisabledByEnv,
	)
	svc.SetListen(cfg.Server.Host, cfg.Server.Port)
	svc.SetPhoneApp(cfg.PhoneApp)
	return svc
}

// provideRootHandler mounts the Connect handlers under /api (so the embedded
// SPA can share the same origin — frontend transport baseUrl="/api"), adds the
// /healthz liveness probe, and serves the web UI (web.Site) from everything else.
func provideRootHandler(h Handlers, interceptors connect.HandlerOption, gate *maintenance.Gate, spa SPAHandler, legacy LegacySPAHandler, manual ManualFS, bt business.Type, cfg *config.Config) http.Handler {
	apiMux := http.NewServeMux()
	apiMux.Handle(healthifacev1connect.NewHealthServiceHandler(h.Health, interceptors))
	apiMux.Handle(userifacev1connect.NewAuthServiceHandler(h.Auth, interceptors))
	apiMux.Handle(userifacev1connect.NewUserServiceHandler(h.Users, interceptors))
	apiMux.Handle(inventoryifacev1connect.NewSupplierServiceHandler(h.Suppliers, interceptors))
	apiMux.Handle(inventoryifacev1connect.NewManufacturerServiceHandler(h.Manufacturers, interceptors))
	apiMux.Handle(inventoryifacev1connect.NewCategoryServiceHandler(h.Categories, interceptors))
	apiMux.Handle(inventoryifacev1connect.NewRecipeServiceHandler(h.Recipes, interceptors))
	apiMux.Handle(inventoryifacev1connect.NewModifierServiceHandler(h.Modifiers, interceptors))
	apiMux.Handle(posifacev1connect.NewShiftServiceHandler(h.Shifts, interceptors))
	apiMux.Handle(posifacev1connect.NewTableServiceHandler(h.Tables, interceptors))
	apiMux.Handle(posifacev1connect.NewKitchenServiceHandler(h.Kitchen, interceptors))
	apiMux.Handle(posifacev1connect.NewChannelServiceHandler(h.Channels, interceptors))
	apiMux.Handle(posifacev1connect.NewRestoReportServiceHandler(h.RestoReports, interceptors))
	apiMux.Handle(inventoryifacev1connect.NewPriceAgreementServiceHandler(h.PriceAgreements, interceptors))
	apiMux.Handle(inventoryifacev1connect.NewProductDiscountServiceHandler(h.ProductDiscounts, interceptors))
	apiMux.Handle(inventoryifacev1connect.NewProductPriceTierServiceHandler(h.ProductPriceTiers, interceptors))
	apiMux.Handle(inventoryifacev1connect.NewProductServiceHandler(h.Products, interceptors))
	apiMux.Handle(inventoryifacev1connect.NewBatchServiceHandler(h.Batches, interceptors))
	apiMux.Handle(inventoryifacev1connect.NewStockMovementServiceHandler(h.Stock, interceptors))
	apiMux.Handle(inventoryifacev1connect.NewStockAnalyticServiceHandler(h.StockAnalytics, interceptors))
	apiMux.Handle(customerifacev1connect.NewCustomerServiceHandler(h.Customers, interceptors))
	apiMux.Handle(financeifacev1connect.NewFinanceServiceHandler(h.Finance, interceptors))
	apiMux.Handle(financeifacev1connect.NewFinanceAnalyticServiceHandler(h.FinanceAnalytics, interceptors))
	apiMux.Handle(financeifacev1connect.NewFinancialStatementServiceHandler(h.Statements, interceptors))
	apiMux.Handle(posifacev1connect.NewSaleServiceHandler(h.Sales, interceptors))
	apiMux.Handle(posifacev1connect.NewSaleAnalyticServiceHandler(h.SaleAnalytics, interceptors))
	apiMux.Handle(connectorifacev1connect.NewConnectorServiceHandler(h.Connectors, interceptors))
	apiMux.Handle(purchasingifacev1connect.NewPurchaseOrderServiceHandler(h.PurchaseOrders, interceptors))
	apiMux.Handle(purchasingifacev1connect.NewPurchaseReceiptServiceHandler(h.PurchaseReceipts, interceptors))
	apiMux.Handle(purchasingifacev1connect.NewPurchasePaymentServiceHandler(h.PurchasePayments, interceptors))
	apiMux.Handle(purchasingifacev1connect.NewPurchaseReturnServiceHandler(h.PurchaseReturns, interceptors))
	apiMux.Handle(branchifacev1connect.NewBranchServiceHandler(h.Branches, interceptors))
	apiMux.Handle(stocktakeifacev1connect.NewStocktakeServiceHandler(h.Stocktakes, interceptors))
	apiMux.Handle(prescriptionifacev1connect.NewPrescriptionServiceHandler(h.Prescriptions, interceptors))
	apiMux.Handle(warehouseifacev1connect.NewWarehouseServiceHandler(h.Warehouses, interceptors))
	apiMux.Handle(warehouseifacev1connect.NewStockTransferServiceHandler(h.Transfers, interceptors))
	apiMux.Handle(warehouseifacev1connect.NewTransferRequestServiceHandler(h.TransferRequests, interceptors))
	apiMux.Handle(settingsifacev1connect.NewSettingsServiceHandler(h.Settings, interceptors))
	apiMux.Handle(unitifacev1connect.NewUnitServiceHandler(h.Units, interceptors))
	apiMux.Handle(backupifacev1connect.NewBackupServiceHandler(h.Backups, interceptors))

	root := http.NewServeMux()
	root.Handle("/api/", http.StripPrefix("/api", gate.Middleware(apiMux)))
	root.HandleFunc("/healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/plain")
		_, _ = w.Write([]byte("ok"))
	})
	// The phone app's APK from the shop's install folder (card JMF17): no
	// sign-in, a phone's browser downloads it from the Aplikasi HP QR.
	root.Handle(settings.PhoneAppDownloadPrefix, h.Settings.PhoneAppDownloads())
	// frontend_v2 at "/", the old screens at /lama while web.legacy_ui is on.
	root.Handle("/", web.Site(spa, legacy, cfg.Web.LegacyUIEnabled()))
	// The user manual: /manual sends the shop to its own type's build.
	manualSite := web.Manual(manual, web.ManualVariant(string(bt)))
	root.Handle(web.ManualPrefix, manualSite)
	root.Handle(web.ManualPrefix+"/", manualSite)
	return root
}

// provideEventRegistry lists who handles which event. A subscriber registers
// here; the bus creates its topic + pull subscriber and runs it.
func provideEventRegistry(fin *finance.FinanceService, sales *sale.SaleAnalytic, stocks *stock.StockAnalytic) *events.Registry {
	reg := events.NewRegistry()
	fin.RegisterEventHandlers(reg)
	sales.RegisterEventHandlers(reg)
	stocks.RegisterEventHandlers(reg)
	return reg
}

// provideEventBus opens the embedded broker (a resource, like provideDB) and
// returns the cleanup that closes it. Starting the relay and consumers is
// lifecycle, in App.Run. The broker's folder holds nothing the database
// doesn't: event_outbox is the source of truth.
func provideEventBus(cfg *config.Config, gormDB *gorm.DB, reg *events.Registry) (*events.Bus, func(), error) {
	bus, err := events.Open(gormDB, reg, events.Options{Dir: cfg.Events.Dir})
	if err != nil {
		return nil, nil, fmt.Errorf("event bus: %w", err)
	}
	cleanup := func() {
		if err := bus.Close(); err != nil {
			slog.Warn("event bus close", "err", err)
		}
	}
	return bus, cleanup, nil
}

func provideHTTPServer(cfg *config.Config, handler http.Handler) *http.Server {
	var protocols http.Protocols
	protocols.SetHTTP1(true)
	protocols.SetUnencryptedHTTP2(true) // h2c: HTTP/2 over plain TCP for gRPC/Connect streams

	return &http.Server{
		Addr:      fmt.Sprintf("%s:%d", cfg.Server.Host, cfg.Server.Port),
		Handler:   handler,
		Protocols: &protocols,
	}
}
