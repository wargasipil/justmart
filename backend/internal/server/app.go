package server

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"gorm.io/gorm"

	"github.com/justmart/backend/internal/business"
	"github.com/justmart/backend/internal/catchup"
	"github.com/justmart/backend/internal/config"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/licensegate"
	"github.com/justmart/backend/internal/metric"
	"github.com/justmart/backend/internal/service/backup"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/finance"
	kitchensvc "github.com/justmart/backend/internal/service/kitchen"
	"github.com/justmart/backend/internal/service/purchasing"
	"github.com/justmart/backend/internal/service/sale"
	"github.com/justmart/backend/internal/service/settings"
	"github.com/justmart/backend/internal/service/stock"
	"github.com/justmart/backend/internal/service/user"
)

// TunnelRunner starts the Cloudflare tunnel and blocks until ctx is cancelled
// or cloudflared exits. nil when no cloudflare_tunnel_token is configured — the
// seam also lets a test substitute a fake without spawning a subprocess.
type TunnelRunner func(ctx context.Context) error

// App is the fully-wired server: every dependency constructed (by Wire — see
// wire.go / wire_gen.go), nothing started yet. Boot performs the one-off boot
// steps; Run listens and drains on signal.
type App struct {
	Cfg    *config.Config
	DB     *gorm.DB
	// Business is the shop's business pack (config business.type), bound to DB.
	Business business.Type
	Users  *user.UserService
	Server *http.Server
	Tunnel TunnelRunner // nil = no cloudflare_tunnel_token configured
	// Events is the in-process event bus (outbox relay + Keuangan's
	// consumers). nil in tests that don't need it.
	Events *events.Bus
	// Backups runs the daily automatic backup (Run starts it) and re-runs the
	// data boot steps after a restore. nil in tests that don't need it.
	Backups *backup.Backups
	// Kitchen is Dapur (card R8): Run starts its ticket printer in a
	// restaurant. nil in tests that don't need it.
	Kitchen *kitchensvc.KitchenService
	// Settings is Pengaturan's service; the browser e2e stands in the PC's
	// network adapters through it (Aplikasi HP, card JMF-QR).
	Settings *settings.SettingsService
}

// Boot runs the side effects a fresh process needs before it serves traffic:
// the bootstrap owner, the set-if-absent receipt seeds, and the abandoned-DRAFT
// sweeper. Construction stays in the Wire graph; this is lifecycle.
func (a *App) Boot(ctx context.Context) error {
	// Licence gate, first and fail-closed. A no-op in every build except the
	// licensed flavor (-tags license), where it blocks — serving the SDK's
	// activation page on loopback — until this install is licensed. Run here
	// rather than before InitApp so it reads the one already-loaded config; the
	// DB is open by now but nothing is exposed, since Run binds the port.
	if err := licensegate.Verify(ctx, licenseOptions(a.Cfg)); err != nil {
		return fmt.Errorf("licence: %w", err)
	}

	// Every analytic metric in the binary must be well-formed (CLAUDE.md "Analytics
	// revamp"): a malformed one stops the boot rather than serving a report that
	// quietly disagrees with itself.
	if err := metric.ValidateDescriptors(); err != nil {
		return err
	}

	// The analytic report tables are fed by events from here on; one never built
	// (or built by older logic) is first rebuilt from the operational tables, history
	// included, before Run starts the event bus.
	if err := a.prepareData(ctx); err != nil {
		return err
	}
	// A restore from backup replaces every row, so it re-runs the same data
	// steps on the restored database (the config's owner can always sign in).
	if a.Backups != nil {
		a.Backups.SetAfterRestore(a.prepareData)
	}

	// Background sweeper: hard-delete abandoned DRAFT carts the POS client missed
	// (crashes, lost sessions). In-process, single-node — like the rate limiter.
	sale.StartDraftSweeper(a.DB)
	return nil
}

// prepareData is the part of the boot that works on the data itself: the
// analytic report tables, the bootstrap owner and the receipt seeds. Boot runs
// it once; a restore from backup runs it again on the restored data.
func (a *App) prepareData(ctx context.Context) error {
	if rebuilt, err := sale.EnsureReports(ctx, a.DB); err != nil {
		return fmt.Errorf("sale reports: %w", err)
	} else if rebuilt {
		slog.Info("rebuilt the sale report tables")
	}
	if rebuilt, err := stock.EnsureReports(ctx, a.DB); err != nil {
		return fmt.Errorf("stock reports: %w", err)
	} else if rebuilt {
		slog.Info("rebuilt the stock report tables")
	}
	// What an older build (no event bus: v1.7.0 after going back to it) wrote
	// since this build last ran is announced now, so the report tables and
	// Keuangan fold it once the bus starts (docs/upgrade.md).
	if _, err := catchup.Run(ctx, a.DB); err != nil {
		return err
	}
	// Restock orders an older build left stuck at "Diterima" though every line
	// is in and nothing is owed (paid before the goods arrived, or settled by a
	// return) are closed now; a no-op once there are none (v2.0.1).
	if n, err := purchasing.CloseSettledOrders(ctx, a.DB); err != nil {
		return fmt.Errorf("close settled restock orders: %w", err)
	} else if n > 0 {
		slog.Info("closed settled restock orders", "count", n)
	}

	if err := a.Users.EnsureBootstrapOwner(ctx, a.Cfg.Bootstrap); err != nil {
		return fmt.Errorf("bootstrap owner: %w", err) // server can't start without it
	}
	// Every active warehouse without a cash takings account gets "Kas
	// <warehouse>" once (v2.0.1): a v1.7.0 shop has no Keuangan accounts, so
	// its cash sales posted nowhere. After the catch-up on purpose: the new
	// account starts at 0 and only sales from now on land in it.
	if made, err := finance.EnsureDefaultCashAccounts(ctx, a.DB); err != nil {
		return fmt.Errorf("default cash accounts: %w", err)
	} else if len(made) > 0 {
		slog.Info("made the default cash accounts", "count", len(made))
	}

	// Seed the receipt header/footer from config.yaml into app_settings on first
	// boot (set-if-absent), so the printed receipt is editable in Settings ▸
	// Printing while existing config-based shops keep their values.
	if err := common.SeedReceiptDefaults(ctx, a.DB, a.Cfg.Printer.Header, a.Cfg.Printer.Footer); err != nil {
		slog.Warn("could not seed receipt defaults", "error", err)
	}
	// Seed the receipt paper width from config.yaml printer.width (set-if-absent),
	// so a config-based shop keeps its width and it's editable in Settings.
	if err := common.SeedReceiptWidth(ctx, a.DB, a.Cfg.Printer.Width); err != nil {
		slog.Warn("could not seed receipt width", "error", err)
	}
	return nil
}

// Run serves until the process is signalled, then drains in-flight requests.
//
// Fly (and Docker/WinSW) send SIGTERM on every deploy, restart and machine
// migration. Without this the process dies mid-request: in-flight sales are
// cut, the detached audit-log goroutines are dropped, and SQLite is left to
// recover its WAL on next boot. Drain instead.
func (a *App) Run(ctx context.Context) error {
	return a.run(ctx, nil)
}

// RunListener is Run on a listener the caller already opened (nil = listen on
// cfg.Server's address, as Run does). The browser e2e harness opens
// 127.0.0.1:0 itself so parallel test shops never race for a port.
func (a *App) RunListener(ctx context.Context, ln net.Listener) error {
	return a.run(ctx, ln)
}

func (a *App) run(ctx context.Context, ln net.Listener) error {
	shutdownCtx, stop := signal.NotifyContext(ctx, os.Interrupt, syscall.SIGTERM)
	defer stop()

	// Optional Cloudflare tunnel (cloudflare_tunnel_token set): run it for as
	// long as the server does. It is a supporting process, not the service — a
	// tunnel that fails to start is logged, never fatal, so the shop keeps
	// working on the LAN. Cancelling shutdownCtx kills cloudflared; tunnelDone
	// lets the shutdown path wait for it to be reaped.
	tunnelDone := a.startTunnel(shutdownCtx)

	// Licensed builds re-verify while running and stop the server when the
	// licence lapses. nil in every other build — and a receive on a nil channel
	// blocks forever, so the select case below is simply never taken.
	licenseCh := a.startLicenseWatch(shutdownCtx)

	// Event bus: the outbox relay and the Keuangan consumers run for as long as
	// the server does and stop with shutdownCtx. Anything they have not handled
	// yet is still in event_outbox and is picked up on the next start.
	if a.Events != nil {
		a.Events.Start(shutdownCtx)
	}

	// Daily automatic backup (Settings > Cadangan > Jadwal). Its first tick
	// makes the backup a switched-off PC missed.
	if a.Backups != nil {
		a.Backups.StartScheduler(shutdownCtx)
	}

	// Kitchen tickets print in the background (card R8): a printer that is off
	// never holds up the till. Only a restaurant writes tickets.
	if a.Kitchen != nil && a.Business == business.Restaurant {
		a.Kitchen.Printer().Start(shutdownCtx)
	}

	errCh := make(chan error, 1)
	go func() {
		var err error
		if ln != nil {
			slog.Info("justmart listening", "addr", ln.Addr().String())
			err = a.Server.Serve(ln)
		} else {
			slog.Info("justmart listening", "addr", a.Server.Addr)
			err = a.Server.ListenAndServe()
		}
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
	}()

	select {
	case err := <-errCh:
		stop()
		a.waitEvents()
		return err
	case reason := <-licenseCh:
		// Drain rather than exit: an in-flight sale still gets committed and
		// answered. The next boot's gate is what keeps it stopped.
		slog.Error("licence is no longer valid; stopping justmart", "reason", reason)
		stop()
		return a.drain(tunnelDone)
	case <-shutdownCtx.Done():
		stop() // restore default handling: a second signal kills immediately
		return a.drain(tunnelDone)
	}
}

// drain shuts the listener down gracefully, bounded, and reaps the tunnel. It
// is the single shutdown path — every reason the server stops (signal, licence)
// goes through it so none of them can drift into a harder kill than the others.
func (a *App) drain(tunnelDone <-chan struct{}) error {
	slog.Info("shutting down; draining in-flight requests")
	drainCtx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if err := a.Server.Shutdown(drainCtx); err != nil {
		slog.Warn("graceful shutdown timed out", "err", err)
		waitTunnel(tunnelDone)
		a.waitEvents()
		return a.Server.Close()
	}
	waitTunnel(tunnelDone)
	a.waitEvents()
	slog.Info("shutdown complete")
	return nil
}

// startLicenseWatch runs the periodic licence re-check in a licensed build and
// returns the channel that carries the reason the first time it fails. It
// returns nil otherwise, which makes the caller's select case unreachable
// without a build-tag branch at the call site.
func (a *App) startLicenseWatch(ctx context.Context) <-chan string {
	if !licensegate.Enabled {
		return nil
	}
	ch := make(chan string, 1)
	go licensegate.Watch(ctx, licenseOptions(a.Cfg), func(reason string) {
		// Non-blocking: Run may already be shutting down for another reason,
		// and the watcher goroutine must never be left wedged on a send.
		select {
		case ch <- reason:
		default:
		}
	})
	return ch
}

// licenseOptions maps the config block onto the guard's options. Empty fields
// are filled by internal/licensegate, which owns the defaults.
func licenseOptions(cfg *config.Config) licensegate.Options {
	return licensegate.Options{
		BaseURL:           cfg.License.BaseURL,
		LicenceID:         cfg.License.ID,
		CacheDir:          cfg.License.CacheDir,
		Grace:             cfg.License.Grace,
		RecheckInterval:   cfg.License.RecheckInterval,
		ActivationTimeout: cfg.License.ActivationTimeout,
		Headless:          cfg.License.Headless,
	}
}

// startTunnel launches the Cloudflare tunnel in the background when one is
// configured, and returns a channel closed once cloudflared has exited (nil
// when there is no tunnel — waitTunnel then returns immediately).
func (a *App) startTunnel(ctx context.Context) <-chan struct{} {
	if a.Tunnel == nil {
		return nil
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		slog.Info("starting cloudflare tunnel")
		if err := a.Tunnel(ctx); err != nil {
			slog.Error("cloudflare tunnel stopped", "err", err)
			return
		}
		slog.Info("cloudflare tunnel stopped")
	}()
	return done
}

// waitEvents waits, bounded, for the event relay and consumers to return
// (their context is already cancelled), so the broker is not closed under them.
func (a *App) waitEvents() {
	if a.Events == nil {
		return
	}
	if !a.Events.Wait(5 * time.Second) {
		slog.Warn("event bus did not stop in time")
	}
}

// waitTunnel blocks until cloudflared has exited, bounded so a wedged child
// process can't hold the shutdown open.
func waitTunnel(done <-chan struct{}) {
	if done == nil {
		return
	}
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		slog.Warn("cloudflare tunnel did not exit in time")
	}
}
