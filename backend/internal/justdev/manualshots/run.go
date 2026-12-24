package manualshots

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
	"sort"
	"time"

	"connectrpc.com/connect"
	"github.com/chromedp/cdproto/emulation"
	"github.com/chromedp/cdproto/page"
	"github.com/chromedp/chromedp"
	"github.com/wargasipil/san_e2e"
	gormlogger "gorm.io/gorm/logger"

	"github.com/justmart/backend/gen/customer_iface/v1/customerifacev1connect"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/gen/inventory_iface/v1/inventoryifacev1connect"
	posv1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/gen/pos_iface/v1/posifacev1connect"
	"github.com/justmart/backend/gen/prescription_iface/v1/prescriptionifacev1connect"
	userv1 "github.com/justmart/backend/gen/user_iface/v1"
	"github.com/justmart/backend/gen/user_iface/v1/userifacev1connect"
	"github.com/justmart/backend/internal/justdev"
	"github.com/justmart/backend/internal/justdev/devshop"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/server"
	"github.com/justmart/backend/internal/web"
)

// Options configures Run.
type Options struct {
	Repo  string   // the Justmart checkout
	Dist  string   // frontend_v2's build ("" = <repo>/frontend_v2/dist)
	Types []string // "" = Types
	Only  []string // shot names ("" = every shot)
	Work  string   // where the throwaway shops live ("" = a temp dir, removed after)
	Out   io.Writer
}

// Shop is one throwaway demo shop being photographed.
type Shop struct {
	Type        string
	URL         string
	Access      string
	Refresh     string
	WarehouseID string
	// SearchWord is typed in the Kasir's search (a word of a product in stock).
	SearchWord string
	products   []*inventoryv1.Product
	sales      posifacev1connect.SaleServiceClient
	shifts     posifacev1connect.ShiftServiceClient
	customers  customerifacev1connect.CustomerServiceClient
	rx         prescriptionifacev1connect.PrescriptionServiceClient
	total      int64 // the last draft cart's total
	// next is the page a Prepare chose (Shot.Path "").
	next string
	// lastShift is the shift the shift shots opened and closed.
	lastShift string
	// rxProduct is a prescription-only product (pharmacy), rxDone says the
	// demo resep exists.
	rxProduct string
	rxDone    bool
	// cashierSold says the dev Kasir has rung up today's demo sales.
	cashierSold bool
}

// Open makes Prepare's page the one the shot opens.
func (s *Shop) Open(path string) { s.next = path }

// Run takes the shots for every type and writes them into the repo.
func Run(ctx context.Context, o Options) error {
	if o.Out == nil {
		o.Out = io.Discard
	}
	if o.Dist == "" {
		o.Dist = filepath.Join(o.Repo, "frontend_v2", "dist")
	}
	if _, err := os.Stat(filepath.Join(o.Dist, "index.html")); err != nil {
		return fmt.Errorf("no frontend_v2 build at %s: build it first (cd frontend_v2 && npx vite build)", o.Dist)
	}
	types := o.Types
	if len(types) == 0 {
		types = Types
	}
	shots, err := Select(o.Only)
	if err != nil {
		return err
	}
	work := o.Work
	if work == "" {
		work, err = os.MkdirTemp("", "justdev-manual-shots-")
		if err != nil {
			return err
		}
		defer os.RemoveAll(work)
	}

	br, err := san_e2e.NewBrowser(san_e2e.Options{})
	if err != nil {
		return err
	}
	defer br.Close()

	for _, typ := range types {
		if err := runType(ctx, o, br, filepath.Join(work, typ), typ, shots); err != nil {
			return fmt.Errorf("%s: %w", typ, err)
		}
	}
	return nil
}

func runType(ctx context.Context, o Options, br *san_e2e.Browser, home, typ string, shots []Shot) error {
	e, err := justdev.OpenDevEnv(o.Repo, home)
	if err != nil {
		return err
	}
	e.State.Driver = justdev.DriverSQLite
	fmt.Fprintf(o.Out, "\n== %s: seeding a demo shop in %s\n", typ, home)
	if _, err := devshop.Seed(ctx, devshop.Options{Env: e, Type: typ, Size: devshop.SizeSmall, Out: o.Out}); err != nil {
		return fmt.Errorf("seed: %w", err)
	}

	// The shop, serving frontend_v2's build like a release binary.
	prevLog := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelWarn})))
	defer slog.SetDefault(prevLog)
	gormlogger.Default = gormlogger.Default.LogMode(gormlogger.Silent)
	app, cleanup, err := server.InitApp(server.ConfigPath(e.ConfigPath()), "manual-shots",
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
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return err
	}
	done := make(chan error, 1)
	go func() { done <- app.RunListener(srvCtx, ln) }()
	defer func() {
		stop()
		select {
		case <-done:
		case <-time.After(30 * time.Second):
		}
	}()

	var wh model.Warehouse
	if err := app.DB.WithContext(ctx).Where("is_default").First(&wh).Error; err != nil {
		return fmt.Errorf("the default warehouse: %w", err)
	}
	s := &Shop{Type: typ, URL: "http://" + ln.Addr().String(), WarehouseID: wh.ID}
	if err := s.signIn(ctx); err != nil {
		return err
	}

	for _, shot := range shots {
		if !shot.ForType(typ) {
			continue
		}
		for _, w := range Widths {
			file := ShotFile(o.Repo, typ, shot.Name, w)
			if err := s.take(ctx, br, shot, w, file); err != nil {
				return fmt.Errorf("shot %s at %d: %w", shot.Name, w, err)
			}
			info, _ := os.Stat(file)
			fmt.Fprintf(o.Out, "  %s (%d KB)\n", rel(o.Repo, file), info.Size()/1024)
		}
	}
	return nil
}

func rel(base, p string) string {
	if r, err := filepath.Rel(base, p); err == nil {
		return filepath.ToSlash(r)
	}
	return p
}

// signIn signs in as the dev owner and picks the products the Kasir shots
// sell: the two non-prescription products with the most stock here.
func (s *Shop) signIn(ctx context.Context) error {
	u := s.URL + "/api"
	auth := userifacev1connect.NewAuthServiceClient(http.DefaultClient, u)
	res, err := auth.Login(ctx, connect.NewRequest(&userv1.LoginRequest{Email: justdev.DevOwnerEmail, Password: justdev.DevPassword}))
	if err != nil {
		return fmt.Errorf("sign in: %w", err)
	}
	s.Access, s.Refresh = res.Msg.GetAccessToken(), res.Msg.GetRefreshToken()
	opt := connect.WithInterceptors(s.headers())
	s.sales = posifacev1connect.NewSaleServiceClient(http.DefaultClient, u, opt)
	s.shifts = posifacev1connect.NewShiftServiceClient(http.DefaultClient, u, opt)
	s.customers = customerifacev1connect.NewCustomerServiceClient(http.DefaultClient, u, opt)
	s.rx = prescriptionifacev1connect.NewPrescriptionServiceClient(http.DefaultClient, u, opt)
	products := inventoryifacev1connect.NewProductServiceClient(http.DefaultClient, u, opt)
	list, err := products.ListProducts(ctx, connect.NewRequest(&inventoryv1.ListProductsRequest{Limit: 1000, Kind: inventoryv1.ProductKind_PRODUCT_KIND_ITEM}))
	if err != nil {
		return fmt.Errorf("list products: %w", err)
	}
	var pick []*inventoryv1.Product
	for _, p := range list.Msg.GetProducts() {
		if p.GetPrescriptionRequired() && s.rxProduct == "" {
			s.rxProduct = p.GetId()
		}
		if !p.GetPrescriptionRequired() && p.GetReadyStock() >= 10 {
			pick = append(pick, p)
		}
	}
	if len(pick) < 2 {
		return errors.New("the demo shop has fewer than two products in stock to sell")
	}
	sort.SliceStable(pick, func(i, j int) bool { return pick[i].GetReadyStock() > pick[j].GetReadyStock() })
	s.products = pick[:2]
	s.SearchWord = firstWord(s.products[0].GetName())
	return nil
}

func firstWord(name string) string {
	for i, r := range name {
		if r == ' ' {
			return name[:i]
		}
	}
	return name
}

func (s *Shop) headers() connect.UnaryInterceptorFunc {
	return func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
			req.Header().Set("Authorization", "Bearer "+s.Access)
			req.Header().Set("X-Warehouse-Id", s.WarehouseID)
			return next(ctx, req)
		}
	}
}

// draftCart starts a cart of the two products (the Kasir restores it from
// justmart_pos_draft, as after a trip to Resep baru).
func (s *Shop) draftCart(ctx context.Context) (map[string]string, error) {
	sale, err := s.sales.StartSale(ctx, connect.NewRequest(&posv1.StartSaleRequest{}))
	if err != nil {
		return nil, fmt.Errorf("StartSale: %w", err)
	}
	id := sale.Msg.GetSale().GetId()
	var total int64
	for i, p := range s.products {
		r, err := s.sales.AddItem(ctx, connect.NewRequest(&posv1.AddItemRequest{SaleId: id, ProductId: p.GetId(), Qty: int32(2 - i)}))
		if err != nil {
			return nil, fmt.Errorf("AddItem %s: %w", p.GetName(), err)
		}
		total = r.Msg.GetSale().GetTotal()
	}
	s.total = total
	return map[string]string{"justmart_pos_draft": id}, nil
}

// payActions fill Tunai with a round amount above the total (the phone opens
// its cart sheet first).
func (s *Shop) payActions(phone bool) []chromedp.Action[chromedp.Void] {
	paid := ((s.total / 50_000) + 1) * 50_000
	var acts []chromedp.Action[chromedp.Void]
	if phone {
		acts = append(acts,
			chromedp.Click(chromedp.CSS(`[data-testid="pos-cart-bar"]`)),
			chromedp.WaitVisible(chromedp.CSS(`[data-testid="pos-cart-sheet"]`)),
		)
	}
	return append(acts,
		chromedp.WaitVisible(chromedp.CSS(`[data-testid="pos-paid"]`)),
		chromedp.SendKeys(chromedp.CSS(`[data-testid="pos-paid"]`), fmt.Sprint(paid)),
		pause(300*time.Millisecond),
	)
}

// take opens one shot in its own browser tab at one width and saves it.
func (s *Shop) take(ctx context.Context, br *san_e2e.Browser, shot Shot, width int, file string) error {
	storage := map[string]string{"justmart_lang": "id", "justmart_warehouse_id": s.WarehouseID}
	if !shot.SignedOut {
		storage["justmart_access_token"] = s.Access
		storage["justmart_refresh_token"] = s.Refresh
	}
	s.next = ""
	if shot.Prepare != nil {
		extra, err := shot.Prepare(s, ctx)
		if err != nil {
			return err
		}
		for k, v := range extra {
			storage[k] = v
		}
	}

	path := shot.Path
	if path == "" {
		path = s.next
	}
	if path == "" {
		return errors.New("no page to open: set Path or call Shop.Open in Prepare")
	}

	tab, closeTab := chromedp.NewContext(br.Context())
	defer closeTab()
	tab, cancel := context.WithTimeout(tab, 90*time.Second)
	defer cancel()

	phone := width < 768
	height, scale := int64(800), 1.0
	if phone {
		height, scale = 844, 2
	}
	if _, err := chromedp.Call(tab, emulation.SetDeviceMetricsOverride, emulation.SetDeviceMetricsOverrideParams{
		Width: int64(width), Height: height, DeviceScaleFactor: scale, Mobile: phone,
	}); err != nil {
		return err
	}
	if _, err := chromedp.Call(tab, emulation.SetTouchEmulationEnabled, emulation.SetTouchEmulationEnabledParams{Enabled: phone}); err != nil {
		return err
	}
	setStorage := `(() => { const kv = ` + jsonOf(storage) + `; localStorage.clear(); for (const k in kv) localStorage.setItem(k, kv[k]); return true; })()`
	steps := []chromedp.Action[chromedp.Void]{
		chromedp.Navigate(s.URL + "/favicon.svg"),
		evalStep(setStorage),
		chromedp.Navigate(s.URL + path),
		evalStep(noMotionJS),
		chromedp.WaitVisible(chromedp.CSS(shot.Ready)),
		settle(),
	}
	if shot.Steps != nil {
		steps = append(steps, shot.Steps(s, phone)...)
		steps = append(steps, settle())
	}
	// A focused field keeps its blinking caret and focus ring out of the shot.
	steps = append(steps, evalStep(`(document.activeElement && document.activeElement.blur && document.activeElement.blur(), true)`))
	if err := chromedp.Do(tab, steps...); err != nil {
		return err
	}
	shotRes, err := chromedp.Call(tab, page.CaptureScreenshot, page.CaptureScreenshotParams{Format: page.CaptureScreenshotFormatWebp, Quality: ptr(int64(82))})
	if err != nil {
		return err
	}
	buf := shotRes.Data
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		return err
	}
	return os.WriteFile(file, buf, 0o644)
}

func jsonOf(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}
