package manualshots

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"time"

	"connectrpc.com/connect"
	"github.com/chromedp/chromedp"

	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/gen/inventory_iface/v1/inventoryifacev1connect"
	stocktakev1 "github.com/justmart/backend/gen/stocktake_iface/v1"
	"github.com/justmart/backend/gen/stocktake_iface/v1/stocktakeifacev1connect"
	warehousev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
	"github.com/justmart/backend/gen/warehouse_iface/v1/warehouseifacev1connect"
)

// stockShots are the screens of the stock pages (card UM3): Daftar produk/obat, Kategori, Pabrik, Batch, Mutasi stok, Stok opname, Pindah stok, Gudang.
// The demo shop has no category, no pabrik, no lot near its expiry, no opname
// and no transfer request: the Prepare steps make them once per shop (they
// run once per width, see stkOf).
var stockShots = []Shot{
	{Name: "produk-daftar", Path: "/products", Ready: `main`, Steps: stkWaitRows},
	{Name: "produk-tambah", Path: "/products/new", Ready: `main`, Steps: stkWaitText("Satuan & harga")},
	{
		Name: "produk-rincian", Ready: `main`,
		Prepare: func(s *Shop, _ context.Context) (map[string]string, error) {
			if len(s.products) == 0 {
				return nil, errors.New("no product picked to open")
			}
			s.Open("/products/" + s.products[0].GetId())
			return nil, nil
		},
		Steps: stkWaitText("Ringkasan"),
	},
	{Name: "produk-label", Path: "/products", Ready: `main`, Steps: stkPickLabels},
	{
		Name: "kategori-daftar", Path: "/products/categories", Ready: `main`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) { return nil, s.stkCategories(ctx) },
		Steps:   stkWaitRows,
	},
	{
		Name: "pabrik-daftar", Path: "/inventory/manufacturers", Ready: `main`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) { return nil, s.stkMakers(ctx) },
		Steps:   stkWaitRows,
	},
	{
		Name: "batch-daftar", Path: "/inventory/batches", Ready: `[data-testid="batch-list"]`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) { return nil, s.stkLots(ctx) },
		Steps: func(*Shop, bool) []chromedp.Action[chromedp.Void] {
			return []chromedp.Action[chromedp.Void]{waitJS(`document.querySelector('[data-testid^="dispose-"]')`)}
		},
	},
	{
		Name: "batch-tambah", Path: "/inventory/batches", Ready: `[data-testid="batch-list"]`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) { return nil, s.stkLots(ctx) },
		Steps:   stkAddBatch,
	},
	{
		Name: "mutasi-stok", Path: "/inventory/movements", Ready: `[data-testid="movement-list"]`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) { return nil, s.stkLots(ctx) },
		Steps:   stkWaitRows,
	},
	{
		Name: "stok-opname-hitung", Ready: `[data-testid="count-sheet"]`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) {
			id, err := s.stkCount(ctx)
			if err != nil {
				return nil, err
			}
			s.Open("/inventory/stocktake/" + id)
			return nil, nil
		},
		Steps: func(*Shop, bool) []chromedp.Action[chromedp.Void] {
			return []chromedp.Action[chromedp.Void]{waitJS(`document.querySelector('[data-testid="count-progress"]')`)}
		},
	},
	{
		Name: "stok-opname-daftar", Path: "/inventory/stocktake", Ready: `[data-testid="stocktake-list"]`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) {
			_, err := s.stkCount(ctx)
			return nil, err
		},
		Steps: stkWaitRows,
	},
	{Name: "pindah-stok-daftar", Path: "/inventory/transfers", Ready: `main`, Steps: stkWaitText("TRF-")},
	{
		Name: "pindah-stok-form", Path: "/inventory/transfers", Ready: `main`,
		Steps: func(s *Shop, phone bool) []chromedp.Action[chromedp.Void] {
			return append(stkWaitText("TRF-")(s, phone),
				clickJS(stkButton("Pindahkan stok")),
				waitJS(`[...document.querySelectorAll('[role=dialog]')].some(d => d.innerText.includes('Dari') && d.innerText.includes('Catatan'))`),
				pause(300*time.Millisecond),
			)
		},
	},
	{
		Name: "pindah-stok-permintaan", Ready: `main`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) {
			id, err := s.stkRequest(ctx)
			if err != nil {
				return nil, err
			}
			s.Open("/inventory/transfers/requests/" + id)
			return nil, nil
		},
		Steps: stkWaitText("Setujui"),
	},
	{Name: "gudang-daftar", Path: "/warehouses", Ready: `main`, Steps: stkWaitText("Cabang Cimahi")},
	{
		Name: "gudang-rincian", Ready: `main`,
		Prepare: func(s *Shop, _ context.Context) (map[string]string, error) {
			s.Open("/warehouses/" + s.WarehouseID)
			return nil, nil
		},
		Steps: stkWaitText("Pengguna dengan akses"),
	},
}

// ---------------------------------------------------------------- steps

// stkWaitRows waits for a list's first row (desktop) or card (phone).
func stkWaitRows(*Shop, bool) []chromedp.Action[chromedp.Void] {
	return []chromedp.Action[chromedp.Void]{waitJS(`document.querySelector('[data-testid="data-row"], [data-testid="data-card"]')`)}
}

// stkWaitText waits until the page shows a text (anywhere: a phone puts the
// header actions in a bottom bar outside main).
func stkWaitText(text string) func(*Shop, bool) []chromedp.Action[chromedp.Void] {
	return func(*Shop, bool) []chromedp.Action[chromedp.Void] {
		return []chromedp.Action[chromedp.Void]{waitJS(`document.body.innerText.includes(` + jsonOf(text) + `)`)}
	}
}

// stkButton finds the visible button with this text or aria-label (a
// desktop header button, or the phone's bottom-bar / round button).
func stkButton(label string) string {
	l := jsonOf(label)
	return `[...document.querySelectorAll('button')].find(b => b.getClientRects().length && (b.innerText.trim() === ` + l + ` || b.getAttribute('aria-label') === ` + l + `))`
}

// stkPickLabels ticks the first two products and opens Cetak label (2).
func stkPickLabels(s *Shop, phone bool) []chromedp.Action[chromedp.Void] {
	tick := func(i int) chromedp.Action[chromedp.Void] {
		return clickJS(fmt.Sprintf(`[...document.querySelectorAll('[data-testid="row-checkbox"], [data-testid="card-checkbox"]')].filter(e => e.getClientRects().length)[%d]`, i))
	}
	return append(stkWaitRows(s, phone),
		tick(0),
		pause(200*time.Millisecond),
		tick(1),
		clickJS(`[...document.querySelectorAll('[data-testid="label-print-selected"]')].find(b => b.getClientRects().length)`),
		waitJS(`[...document.querySelectorAll('[role=dialog]')].some(d => d.innerText.includes('Total label'))`),
		pause(300*time.Millisecond),
	)
}

// stkAddBatch opens Tambah batch, picks a product with packs and types a
// quantity, so the unit and the cost per unit show.
func stkAddBatch(s *Shop, _ bool) []chromedp.Action[chromedp.Void] {
	return []chromedp.Action[chromedp.Void]{
		clickJS(stkButton("Tambah batch")),
		chromedp.WaitVisible(chromedp.CSS(`[data-testid="add-batch-product"]`)),
		chromedp.SendKeys(chromedp.CSS(`[data-testid="add-batch-product"]`), s.SearchWord),
		clickJS(`(() => { const i = document.querySelector('[data-testid="add-batch-product"]'); const box = i && i.parentElement && i.parentElement.parentElement; return box ? box.querySelector('ul button') : null; })()`),
		chromedp.WaitVisible(chromedp.CSS(`[data-testid="add-batch-qty"]`)),
		chromedp.SendKeys(chromedp.CSS(`[data-testid="add-batch-qty"]`), "2"),
		pause(300 * time.Millisecond),
	}
}

// ---------------------------------------------------------------- data

// stkState is what the stock shots made in one shop (Prepare runs once per
// width; nothing is made twice).
type stkState struct {
	lots       bool
	categories bool
	makers     bool
	count      string // the running opname
	request    string // the transfer request
}

var stkDone = map[*Shop]*stkState{}

func stkOf(s *Shop) *stkState {
	st := stkDone[s]
	if st == nil {
		st = &stkState{}
		stkDone[s] = st
	}
	return st
}

func (s *Shop) stkOpt() connect.ClientOption { return connect.WithInterceptors(s.headers()) }

// stkBearer signs calls as another user (the token of signInAs).
func stkBearer(token, warehouseID string) connect.UnaryInterceptorFunc {
	return func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
			req.Header().Set("Authorization", "Bearer "+token)
			req.Header().Set("X-Warehouse-Id", warehouseID)
			return next(ctx, req)
		}
	}
}

// stkLots receives two lots by hand in the main warehouse: one expired nine
// days ago (the red Musnahkan) and one expiring in 18 days, so the Batch
// page's "Perlu tindakan" is not empty and today's Mutasi has receipts.
func (s *Shop) stkLots(ctx context.Context) error {
	st := stkOf(s)
	if st.lots {
		return nil
	}
	u := s.URL + "/api"
	products := inventoryifacev1connect.NewProductServiceClient(http.DefaultClient, u, s.stkOpt())
	list, err := products.ListProducts(ctx, connect.NewRequest(&inventoryv1.ListProductsRequest{Limit: 1000, Kind: inventoryv1.ProductKind_PRODUCT_KIND_ITEM}))
	if err != nil {
		return fmt.Errorf("ListProducts: %w", err)
	}
	var picks []*inventoryv1.Product
	for _, p := range list.Msg.GetProducts() {
		if p.GetPrescriptionRequired() || p.GetExpiryDefault() == inventoryv1.ExpiryDefault_EXPIRY_DEFAULT_NONE {
			continue
		}
		picks = append(picks, p)
		if len(picks) == 2 {
			break
		}
	}
	if len(picks) < 2 {
		return errors.New("the demo shop has fewer than two products that expire")
	}
	batches := inventoryifacev1connect.NewBatchServiceClient(http.DefaultClient, u, s.stkOpt())
	now := time.Now()
	lots := []struct {
		p    *inventoryv1.Product
		no   string
		days int
		qty  int64
	}{
		{picks[0], "B" + now.AddDate(0, -8, 0).Format("0601") + "-017", -9, 6},
		{picks[1], "B" + now.AddDate(0, -5, 0).Format("0601") + "-044", 18, 12},
	}
	for _, l := range lots {
		// A pharmacy refuses a NEW lot that already expired (v2.1.1,
		// batch.expiry_past), the way real stock gets old instead: the lot
		// comes in with a later date, then its expiry is set to the one
		// printed on the pack.
		days := l.days
		if days < 0 {
			days = 365
		}
		made, err := batches.CreateBatch(ctx, connect.NewRequest(&inventoryv1.CreateBatchRequest{
			ProductId:       l.p.GetId(),
			BatchNumber:     l.no,
			ExpiryDate:      now.AddDate(0, 0, days).Format("2006-01-02"),
			ExpirySource:    inventoryv1.ExpirySource_EXPIRY_SOURCE_ENTERED,
			CostPrice:       l.p.GetReferenceCost(),
			ReceivedAt:      now.AddDate(0, -3, 0).Format("2006-01-02"),
			InitialQuantity: l.qty,
		}))
		if err != nil {
			return fmt.Errorf("CreateBatch %s: %w", l.p.GetName(), err)
		}
		if l.days < 0 {
			if _, err := batches.SetBatchExpiry(ctx, connect.NewRequest(&inventoryv1.SetBatchExpiryRequest{
				BatchId:      made.Msg.GetBatch().GetId(),
				ExpiryDate:   now.AddDate(0, 0, l.days).Format("2006-01-02"),
				ExpirySource: inventoryv1.ExpirySource_EXPIRY_SOURCE_ENTERED,
				Reason:       "Tanggal sesuai kemasan",
			})); err != nil {
				return fmt.Errorf("SetBatchExpiry %s: %w", l.p.GetName(), err)
			}
		}
	}
	st.lots = true
	return nil
}

type stkCategory struct {
	name, note string
	rx         bool
	subs       []string
}

func stkCategoryTree(typ string) []stkCategory {
	if typ == "pharmacy" {
		return []stkCategory{
			{name: "Obat bebas", note: "Logo lingkaran hijau", subs: []string{"Analgesik", "Vitamin & suplemen"}},
			{name: "Obat keras", note: "Logo lingkaran merah huruf K", rx: true, subs: []string{"Antibiotik", "Antihistamin"}},
			{name: "Alat kesehatan", subs: []string{"Perban & plester"}},
		}
	}
	return []stkCategory{
		{name: "Makanan & minuman", note: "Barang yang punya tanggal kedaluwarsa", subs: []string{"Mi instan", "Minuman", "Kopi & gula"}},
		{name: "Kebutuhan rumah", subs: []string{"Sabun & deterjen", "Alat rumah tangga"}},
	}
}

// stkCategories adds the demo categories (a group and its sub-categories)
// that are not there yet.
func (s *Shop) stkCategories(ctx context.Context) error {
	st := stkOf(s)
	if st.categories {
		return nil
	}
	c := inventoryifacev1connect.NewCategoryServiceClient(http.DefaultClient, s.URL+"/api", s.stkOpt())
	have, err := c.ListCategories(ctx, connect.NewRequest(&inventoryv1.ListCategoriesRequest{IncludeInactive: true, Limit: 500}))
	if err != nil {
		return fmt.Errorf("ListCategories: %w", err)
	}
	ids := map[string]string{} // "parent|name" -> id
	for _, x := range have.Msg.GetCategories() {
		ids[x.GetParentId()+"|"+x.GetName()] = x.GetId()
	}
	for _, g := range stkCategoryTree(s.Type) {
		gid, ok := ids["|"+g.name]
		if !ok {
			r, err := c.CreateCategory(ctx, connect.NewRequest(&inventoryv1.CreateCategoryRequest{Name: g.name, Note: g.note, PrescriptionOnly: g.rx}))
			if err != nil {
				return fmt.Errorf("CreateCategory %s: %w", g.name, err)
			}
			gid = r.Msg.GetCategory().GetId()
		}
		for _, sub := range g.subs {
			if _, ok := ids[gid+"|"+sub]; ok {
				continue
			}
			if _, err := c.CreateCategory(ctx, connect.NewRequest(&inventoryv1.CreateCategoryRequest{Name: sub, ParentId: gid})); err != nil {
				return fmt.Errorf("CreateCategory %s: %w", sub, err)
			}
		}
	}
	st.categories = true
	return nil
}

// stkMakers adds three demo pabrik (by code, once).
func (s *Shop) stkMakers(ctx context.Context) error {
	st := stkOf(s)
	if st.makers {
		return nil
	}
	c := inventoryifacev1connect.NewManufacturerServiceClient(http.DefaultClient, s.URL+"/api", s.stkOpt())
	have, err := c.ListManufacturers(ctx, connect.NewRequest(&inventoryv1.ListManufacturersRequest{IncludeInactive: true, Limit: 200}))
	if err != nil {
		return fmt.Errorf("ListManufacturers: %w", err)
	}
	codes := map[string]bool{}
	for _, m := range have.Msg.GetManufacturers() {
		codes[m.GetCode()] = true
	}
	makers := []*inventoryv1.CreateManufacturerRequest{
		{Code: "IDF-01", Name: "PT Indofood Sukses Makmur Tbk", Address: "Jakarta Selatan", Phone: "021-57958822"},
		{Code: "ULV-01", Name: "PT Unilever Indonesia Tbk", Address: "Tangerang", Phone: "021-80827000"},
		{Code: "WNG-01", Name: "PT Wings Surya", Address: "Surabaya", Phone: "031-3530011"},
	}
	if s.Type == "pharmacy" {
		makers = []*inventoryv1.CreateManufacturerRequest{
			{Code: "KLB-01", Name: "PT Kalbe Farma Tbk", Address: "Jakarta Timur", Phone: "021-42873888"},
			{Code: "SNB-01", Name: "PT Sanbe Farma", Address: "Bandung", Phone: "022-6030350"},
			{Code: "KF-01", Name: "PT Kimia Farma Tbk", Address: "Jakarta Pusat", Phone: "021-3847709"},
		}
	}
	for _, m := range makers {
		if codes[m.GetCode()] {
			continue
		}
		if _, err := c.CreateManufacturer(ctx, connect.NewRequest(m)); err != nil {
			return fmt.Errorf("CreateManufacturer %s: %w", m.GetCode(), err)
		}
	}
	st.makers = true
	return nil
}

// stkCount starts an opname in the main warehouse with every lot in stock and
// counts the first six lines, one of them two short (or finds the running
// one).
func (s *Shop) stkCount(ctx context.Context) (string, error) {
	st := stkOf(s)
	if st.count != "" {
		return st.count, nil
	}
	c := stocktakeifacev1connect.NewStocktakeServiceClient(http.DefaultClient, s.URL+"/api", s.stkOpt())
	list, err := c.ListStocktakes(ctx, connect.NewRequest(&stocktakev1.ListStocktakesRequest{Status: "DRAFT", Limit: 10}))
	if err != nil {
		return "", fmt.Errorf("ListStocktakes: %w", err)
	}
	for _, x := range list.Msg.GetSessions() {
		if x.GetStatus() == "DRAFT" {
			st.count = x.GetId()
			return st.count, nil
		}
	}
	started, err := c.StartStocktake(ctx, connect.NewRequest(&stocktakev1.StartStocktakeRequest{Name: "Opname rak depan"}))
	if err != nil {
		return "", fmt.Errorf("StartStocktake: %w", err)
	}
	id := started.Msg.GetSession().GetId()
	if _, err := c.AddAllInStockBatches(ctx, connect.NewRequest(&stocktakev1.AddAllInStockBatchesRequest{SessionId: id})); err != nil {
		return "", fmt.Errorf("AddAllInStockBatches: %w", err)
	}
	got, err := c.GetStocktake(ctx, connect.NewRequest(&stocktakev1.GetStocktakeRequest{Id: id}))
	if err != nil {
		return "", fmt.Errorf("GetStocktake: %w", err)
	}
	for i, l := range got.Msg.GetLines() {
		if i >= 6 {
			break
		}
		n := l.GetExpectedQty()
		if i == 1 && n >= 2 {
			n -= 2
		}
		if _, err := c.RecordCount(ctx, connect.NewRequest(&stocktakev1.RecordCountRequest{LineId: l.GetId(), CountedQty: n})); err != nil {
			return "", fmt.Errorf("RecordCount: %w", err)
		}
	}
	st.count = id
	return id, nil
}

// stkRequest has the branch's Kasir ask the main warehouse for two products
// (a waiting transfer request the owner may approve).
func (s *Shop) stkRequest(ctx context.Context) (string, error) {
	st := stkOf(s)
	if st.request != "" {
		return st.request, nil
	}
	u := s.URL + "/api"
	whs, err := warehouseifacev1connect.NewWarehouseServiceClient(http.DefaultClient, u, s.stkOpt()).
		ListWarehouses(ctx, connect.NewRequest(&warehousev1.ListWarehousesRequest{Limit: 100}))
	if err != nil {
		return "", fmt.Errorf("ListWarehouses: %w", err)
	}
	branch := ""
	for _, w := range whs.Msg.GetWarehouses() {
		if w.GetActive() && !w.GetIsDefault() && w.GetId() != s.WarehouseID {
			branch = w.GetId()
			break
		}
	}
	if branch == "" {
		return "", errors.New("the demo shop has no second warehouse")
	}
	if len(s.products) < 2 {
		return "", errors.New("no products picked to ask for")
	}
	storage, err := s.signInAs(ctx, "kasir2@dev.local")
	if err != nil {
		return "", err
	}
	client := warehouseifacev1connect.NewTransferRequestServiceClient(http.DefaultClient, u,
		connect.WithInterceptors(stkBearer(storage["justmart_access_token"], branch)))
	var lines []*warehousev1.CreateTransferRequestLineInput
	for i, p := range s.products[:2] {
		q := p.GetReadyStock() / 2
		if want := int64(24 / (i + 1)); q > want {
			q = want
		}
		if q < 1 {
			q = 1
		}
		lines = append(lines, &warehousev1.CreateTransferRequestLineInput{ProductId: p.GetId(), Qty: int32(q)})
	}
	made, err := client.CreateTransferRequest(ctx, connect.NewRequest(&warehousev1.CreateTransferRequestRequest{
		FromWarehouseId: s.WarehouseID, ToWarehouseId: branch, Note: "Rak cabang menipis", Lines: lines,
	}))
	if err != nil {
		return "", fmt.Errorf("CreateTransferRequest: %w", err)
	}
	st.request = made.Msg.GetRequest().GetId()
	return st.request, nil
}
