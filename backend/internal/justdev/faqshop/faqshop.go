// Package faqshop is the throwaway shop the FAQ tutorial videos are recorded
// against (`justdev faq-shop`, docs/videos.md): a fresh small demo shop of one
// business type (justdev seed, in a temp folder, never the dev database or San's
// config.yaml), the real server graph serving frontend_v2's build on
// 127.0.0.1:<port>, kept running until the process is stopped. The Playwright
// recorders in frontend_v2/tests/faq start it themselves (webServer) and sign
// in over the API with the dev owner, so no password is ever typed on camera.
//
// The Cloudflare tunnel is neither configured nor switched off by environment:
// config.yaml carries an empty token and JUSTMART_CLOUDFLARE_TUNNEL_TOKEN is
// unset, so Pengaturan ▸ Akses jarak jauh reads exactly as on a fresh shop PC
// ("Mati"). A token typed in a recording is saved but never used: the tunnel
// only starts when the server starts, and this one never restarts.
package faqshop

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"connectrpc.com/connect"

	gormlogger "gorm.io/gorm/logger"

	settingsv1 "github.com/justmart/backend/gen/settings_iface/v1"
	"github.com/justmart/backend/gen/settings_iface/v1/settingsifacev1connect"
	userv1 "github.com/justmart/backend/gen/user_iface/v1"
	"github.com/justmart/backend/gen/user_iface/v1/userifacev1connect"
	"github.com/justmart/backend/internal/justdev"
	"github.com/justmart/backend/internal/justdev/devshop"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/server"
	"github.com/justmart/backend/internal/web"
)

// DefaultPort is where the recorders expect the shop (playwright.faq.config.ts).
const DefaultPort = 18190

// Options configures Serve.
type Options struct {
	Repo string // the Justmart checkout
	Dist string // frontend_v2's build ("" = <repo>/frontend_v2/dist)
	Type string // justdev.TypePharmacy | TypeRetail ("" = retail)
	Port int    // 0 = DefaultPort; -1 = any free port (tests)
	Home string // where the shop lives ("" = a temp dir, removed after)
	Out  io.Writer
	// Ready is called once the shop answers, with what a recorder needs.
	Ready func(Info)
}

// Info is the running shop: what `justdev faq-shop` prints and writes to
// <home>/faq-shop.json.
type Info struct {
	Type        string `json:"type"`
	URL         string `json:"url"`
	Email       string `json:"email"`
	Password    string `json:"password"`
	WarehouseID string `json:"warehouseId"`
	Home        string `json:"home"`
}

// Serve seeds the shop, serves it until ctx is done, then shuts it down and
// removes the temp folder.
func Serve(ctx context.Context, o Options) (err error) {
	if o.Out == nil {
		o.Out = io.Discard
	}
	if o.Dist == "" {
		o.Dist = filepath.Join(o.Repo, "frontend_v2", "dist")
	}
	if _, err := os.Stat(filepath.Join(o.Dist, "index.html")); err != nil {
		return fmt.Errorf("no frontend_v2 build at %s: build it first (cd frontend_v2 && npx vite build)", o.Dist)
	}
	if o.Type == "" {
		o.Type = justdev.TypeRetail
	}
	typ, err := justdev.ValidType(o.Type)
	if err != nil {
		return err
	}
	port := o.Port
	if port == 0 {
		port = DefaultPort
	}
	if port < 0 {
		port = 0
	}
	// Take the port first: a second recorder run must fail at once, not after
	// a minute of seeding.
	ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", port))
	if err != nil {
		return fmt.Errorf("127.0.0.1:%d is taken (another faq-shop still running?): %w", port, err)
	}
	defer ln.Close()

	home := o.Home
	if home == "" {
		home, err = os.MkdirTemp("", "justdev-faq-shop-")
		if err != nil {
			return err
		}
		defer os.RemoveAll(home)
	} else if entries, err := os.ReadDir(home); err == nil && len(entries) > 0 {
		// Never seed over (or next to) something that is already there.
		return fmt.Errorf("--home %s is not empty: the shop is seeded fresh every time", home)
	}
	e, err := justdev.OpenDevEnv(o.Repo, home)
	if err != nil {
		return err
	}
	e.State.Driver = justdev.DriverSQLite
	fmt.Fprintf(o.Out, "faq-shop: seeding a small %s demo shop in %s\n", typ, home)
	if _, err := devshop.Seed(ctx, devshop.Options{Env: e, Type: typ, Size: devshop.SizeSmall, Out: o.Out}); err != nil {
		return fmt.Errorf("seed: %w", err)
	}
	// A receipt printer that takes the bytes and drops them: the label and
	// receipt recorders print "for real" (the server renders ESC/POS and sends
	// it over TCP) without a printer on the desk.
	sink, err := startPrinterSink(ctx, o.Out)
	if err != nil {
		return err
	}
	defer sink.Close()
	if err := usePrinter(e.ConfigPath(), sink.Addr().String()); err != nil {
		return err
	}
	// The seed switched the tunnel off through the environment (a dev shop
	// never opens one). Unset it: the Akses jarak jauh panel must read as on a
	// shop PC, and the config's token is empty, so nothing can start.
	_ = os.Unsetenv("JUSTMART_CLOUDFLARE_TUNNEL_TOKEN")

	prevLog := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelWarn})))
	defer slog.SetDefault(prevLog)
	gormlogger.Default = gormlogger.Default.LogMode(gormlogger.Silent)
	app, cleanup, err := server.InitApp(server.ConfigPath(e.ConfigPath()), "faq-shop",
		server.SPAHandler(web.HandlerFS(os.DirFS(o.Dist))), nil, nil)
	if err != nil {
		return fmt.Errorf("open the shop: %w", err)
	}
	defer cleanup()
	srvCtx, stop := context.WithCancel(ctx)
	defer stop()
	if err := app.Boot(srvCtx); err != nil {
		return fmt.Errorf("boot: %w", err)
	}
	var wh model.Warehouse
	if err := app.DB.WithContext(ctx).Where("is_default").First(&wh).Error; err != nil {
		return fmt.Errorf("the default warehouse: %w", err)
	}
	// People names a shop owner would recognise (the seed's are "Admin Dev").
	for email, name := range StaffNames {
		if err := app.DB.WithContext(ctx).Model(&model.User{}).Where("email = ?", email).Update("name", name).Error; err != nil {
			return fmt.Errorf("rename %s: %w", email, err)
		}
	}

	done := make(chan error, 1)
	go func() { done <- app.RunListener(srvCtx, ln) }()

	info := Info{Type: typ, URL: "http://" + ln.Addr().String(), Email: justdev.DevOwnerEmail,
		Password: justdev.DevPassword, WarehouseID: wh.ID, Home: home}
	if err := waitHealthy(ctx, info.URL); err != nil {
		stop()
		<-done
		return err
	}
	if err := retitle(ctx, info); err != nil {
		stop()
		<-done
		return err
	}
	b, _ := json.MarshalIndent(info, "", "  ")
	if err := os.WriteFile(filepath.Join(home, "faq-shop.json"), b, 0o644); err != nil {
		return err
	}
	fmt.Fprintf(o.Out, "faq-shop: ready at %s (owner %s / %s); stop with Ctrl+C\n", info.URL, info.Email, info.Password)
	if o.Ready != nil {
		o.Ready(info)
	}

	select {
	case err := <-done:
		if err != nil && !errors.Is(err, http.ErrServerClosed) && !errors.Is(err, context.Canceled) {
			return err
		}
		return nil
	case <-ctx.Done():
		stop()
		select {
		case <-done:
		case <-time.After(30 * time.Second):
		}
		return nil
	}
}

func waitHealthy(ctx context.Context, base string) error {
	deadline := time.Now().Add(30 * time.Second)
	for time.Now().Before(deadline) {
		req, _ := http.NewRequestWithContext(ctx, http.MethodGet, base+"/healthz", nil)
		if res, err := http.DefaultClient.Do(req); err == nil {
			res.Body.Close()
			if res.StatusCode == http.StatusOK {
				return nil
			}
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(200 * time.Millisecond):
		}
	}
	return errors.New("the shop did not answer /healthz within 30 s")
}

// Titles are the shop names the videos show (the seed's "(dev)" title is for
// developers, not for a video a shop owner watches).
var Titles = map[string]string{justdev.TypeRetail: "Toko Sinar Jaya", justdev.TypePharmacy: "Apotek Sehat Sentosa"}

// StaffNames renames the seeded users (by email) for the camera.
var StaffNames = map[string]string{
	justdev.DevOwnerEmail: "Budi",
	"admin@dev.local":     "Rina",
	"kasir@dev.local":     "Dewi",
	"apoteker@dev.local":  "Sari",
}

// retitle names the shop for the camera, as its owner would in Pengaturan.
func retitle(ctx context.Context, info Info) error {
	base := info.URL + "/api"
	auth := userifacev1connect.NewAuthServiceClient(http.DefaultClient, base)
	res, err := auth.Login(ctx, connect.NewRequest(&userv1.LoginRequest{Email: info.Email, Password: info.Password}))
	if err != nil {
		return fmt.Errorf("sign in: %w", err)
	}
	settings := settingsifacev1connect.NewSettingsServiceClient(http.DefaultClient, base)
	req := connect.NewRequest(&settingsv1.UpdateSettingsRequest{LowStockThreshold: 10, AppTitle: Titles[info.Type], RefundWindowDays: 7})
	req.Header().Set("Authorization", "Bearer "+res.Msg.GetAccessToken())
	if _, err := settings.UpdateSettings(ctx, req); err != nil {
		return fmt.Errorf("set the shop title: %w", err)
	}
	return nil
}

// usePrinter switches the dev config's printer on, pointed at addr.
func usePrinter(configPath, addr string) error {
	b, err := os.ReadFile(configPath)
	if err != nil {
		return err
	}
	text := strings.ReplaceAll(string(b), "\r\n", "\n")
	const off = "printer:\n  enabled: false\n"
	if strings.Count(text, off) != 1 {
		return fmt.Errorf("%s: no single %q block to switch on", configPath, "printer: enabled: false")
	}
	text = strings.Replace(text, off, "printer:\n  enabled: true\n  address: "+addr+"\n  timeout: 5s\n", 1)
	return os.WriteFile(configPath, []byte(text), 0o600)
}

// startPrinterSink accepts raw-TCP print jobs on 127.0.0.1 and discards them.
func startPrinterSink(ctx context.Context, out io.Writer) (net.Listener, error) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			go func() {
				defer c.Close()
				_ = c.SetDeadline(time.Now().Add(30 * time.Second))
				n, _ := io.Copy(io.Discard, c)
				fmt.Fprintf(out, "faq-shop: printer received %d bytes\n", n)
			}()
		}
	}()
	go func() { <-ctx.Done(); ln.Close() }()
	return ln, nil
}
