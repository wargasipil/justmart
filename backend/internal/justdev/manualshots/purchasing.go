package manualshots

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"sort"
	"time"

	"connectrpc.com/connect"
	"github.com/chromedp/chromedp"

	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/gen/inventory_iface/v1/inventoryifacev1connect"
	purchasingv1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/gen/purchasing_iface/v1/purchasingifacev1connect"
)

// purchaseShots are the screens of the buying pages (card UM3): Restok, Pemasok, Retur ke pemasok, Kesepakatan harga.
// The demo shop (justdev seed) already holds restock orders in every status
// (a DRAFT, a SENT one waiting for goods, a PARTIALLY_RECEIVED one, RECEIVED
// ones paid in part or not at all, a CLOSED and a VOIDED one); the supplier
// returns and price agreements these pages show are made over the API, once
// per shop (buyStates), the first time a shot needs them.
var purchaseShots = []Shot{
	// ---- Restok
	{Name: "restok-daftar", Path: "/purchasing", Ready: `main`, Steps: waitRows(`[aria-label^="Aksi untuk PO-"]`, `PO-\d`)},
	{
		// Duplikat of the order waiting for goods: the Buat PO form, filled.
		Name: "restok-buat", Ready: `[data-testid="po-form"]`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) {
			o, err := buyOrderIn(ctx, s, purchasingv1.POStatus_PO_STATUS_SENT)
			if err != nil {
				return nil, err
			}
			s.Open("/purchasing/new?from=" + o.GetId())
			return nil, nil
		},
		Steps: func(*Shop, bool) []chromedp.Action[chromedp.Void] {
			return []chromedp.Action[chromedp.Void]{
				waitJS(`document.querySelector('[data-testid^="po-line-"][data-testid$="-qty"]')`),
				pause(300 * time.Millisecond),
			}
		},
	},
	{
		Name: "restok-terima", Ready: `[data-testid="po-track"]`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) {
			o, err := buyOrderIn(ctx, s, purchasingv1.POStatus_PO_STATUS_SENT)
			if err != nil {
				return nil, err
			}
			s.Open("/purchasing/" + o.GetId())
			return nil, nil
		},
		Steps: func(*Shop, bool) []chromedp.Action[chromedp.Void] {
			return []chromedp.Action[chromedp.Void]{
				clickJS(buyButton("Terima barang")),
				waitJS(`document.querySelector('[data-testid="receive-dialog"] [data-testid^="recv-"][data-testid$="-left"]')`),
				pause(300 * time.Millisecond),
			}
		},
	},
	{
		Name: "restok-rincian", Ready: `[data-testid="po-track"]`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) {
			o, err := buyOrderIn(ctx, s, purchasingv1.POStatus_PO_STATUS_PARTIALLY_RECEIVED)
			if err != nil {
				return nil, err
			}
			s.Open("/purchasing/" + o.GetId())
			return nil, nil
		},
		Steps: func(*Shop, bool) []chromedp.Action[chromedp.Void] {
			return []chromedp.Action[chromedp.Void]{waitJS(`/RCV-\d/.test(document.querySelector('main').innerText)`)}
		},
	},

	// ---- Pemasok
	{Name: "pemasok-daftar", Path: "/inventory/suppliers", Ready: `main`, Steps: waitRows(`[aria-label^="Aksi untuk "]`, `[A-Z]{3}-0\d`)},
	{
		Name: "pemasok-tagihan", Ready: `main`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) {
			sup, err := buySupplier(ctx, s)
			if err != nil {
				return nil, err
			}
			s.Open("/inventory/suppliers/" + sup + "?tab=bills")
			return nil, nil
		},
		Steps: func(*Shop, bool) []chromedp.Action[chromedp.Void] {
			return []chromedp.Action[chromedp.Void]{waitJS(`/PO-\d/.test(document.querySelector('main').innerText)`)}
		},
	},

	// ---- Retur ke pemasok
	{
		Name: "retur-form", Ready: `[data-testid="return-form"]`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) {
			st, err := buyReturns(ctx, s)
			if err != nil {
				return nil, err
			}
			s.Open("/supplier-returns/new?batches=" + st.formLot + "&wh=" + s.WarehouseID)
			return nil, nil
		},
		Steps: func(*Shop, bool) []chromedp.Action[chromedp.Void] {
			return []chromedp.Action[chromedp.Void]{waitJS(`document.querySelector('[data-testid="return-qty"]')`)}
		},
	},
	{
		Name: "retur-selesaikan", Ready: `[data-testid="return-track"]`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) {
			st, err := buyReturns(ctx, s)
			if err != nil {
				return nil, err
			}
			s.Open("/supplier-returns/" + st.sentReturn)
			return nil, nil
		},
		Steps: func(*Shop, bool) []chromedp.Action[chromedp.Void] {
			return []chromedp.Action[chromedp.Void]{
				clickJS(buyButton("Selesaikan")),
				waitJS(`document.querySelector('[data-testid="settle-dialog"] [data-testid="settle-choice"]')`),
				// The first line settles as Uang / kredit, kept as Saldo di pemasok.
				clickJS(`[...document.querySelectorAll('[data-testid="settle-choice"] label, [data-testid="settle-choice"] [data-part="item"]')].find(el => el.innerText.trim() === 'Uang / kredit')`),
				waitJS(`document.querySelector('[data-testid="settle-money-form"]')`),
				clickJS(`document.querySelector('[data-testid="settle-form-credit"]')`),
				pause(300 * time.Millisecond),
			}
		},
	},
	{
		Name: "retur-daftar", Path: "/supplier-returns?q=all", Ready: `main`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) {
			_, err := buyReturns(ctx, s)
			return nil, err
		},
		Steps: func(*Shop, bool) []chromedp.Action[chromedp.Void] {
			return []chromedp.Action[chromedp.Void]{waitJS(`/RTN-\d/.test(document.querySelector('main').innerText)`)}
		},
	},
	{
		Name: "retur-saldo", Ready: `main`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) {
			st, err := buyReturns(ctx, s)
			if err != nil {
				return nil, err
			}
			s.Open("/inventory/suppliers/" + st.supplier + "?tab=returns")
			return nil, nil
		},
		Steps: func(*Shop, bool) []chromedp.Action[chromedp.Void] {
			return []chromedp.Action[chromedp.Void]{
				waitJS(`document.querySelector('[data-testid="credit-tiles"]') && document.querySelector('[data-testid="credit-entry"]')`),
			}
		},
	},

	// ---- Kesepakatan harga
	{
		Name: "kesepakatan-daftar", Path: "/inventory/price-agreements", Ready: `main`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) {
			_, err := buyAgreements(ctx, s)
			return nil, err
		},
		Steps: func(*Shop, bool) []chromedp.Action[chromedp.Void] {
			return []chromedp.Action[chromedp.Void]{waitJS(`document.querySelector('[aria-label^="Tindakan untuk "]')`)}
		},
	},
	{
		// Kesepakatan baru for the demo supplier, one product added and priced.
		Name: "kesepakatan-baru", Ready: `[data-testid="agr-form"]`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) {
			st, err := buyAgreements(ctx, s)
			if err != nil {
				return nil, err
			}
			s.Open("/inventory/price-agreements/new?supplier=" + st.supplier)
			return nil, nil
		},
		Steps: func(s *Shop, _ bool) []chromedp.Action[chromedp.Void] {
			st := buyStateOf(s)
			name := jsQuote(st.formProduct)
			return []chromedp.Action[chromedp.Void]{
				buyType(`[data-testid="line-search"]`, st.formProduct),
				waitJS(`[...document.querySelectorAll('[data-testid="line-results"] button')].some(b => b.innerText.includes('` + name + `'))`),
				clickJS(`[...document.querySelectorAll('[data-testid="line-results"] button')].find(b => b.innerText.includes('` + name + `'))`),
				waitJS(`document.querySelector('[data-testid="agr-line-1-price"]')`),
				buyType(`[data-testid="agr-line-1-price"]`, fmt.Sprint(st.formPrice)),
				pause(300 * time.Millisecond),
			}
		},
	},
}

// ---------------------------------------------------------------- steps

// buyButton finds a shown button by its exact text (a desktop header button
// or a phone's bottom bar, which is fixed: offsetParent is null there, so
// visibility is read from its boxes).
func buyButton(text string) string {
	return `[...document.querySelectorAll('button')].find(b => b.getClientRects().length > 0 && b.innerText.trim() === '` + jsQuote(text) + `')`
}

// buyType types into an input the way React sees it (the native value setter
// and an input event); sel may name the input or an element around it.
func buyType(sel, text string) chromedp.Action[chromedp.Void] {
	return evalStep(`(() => {
  const el = document.querySelector('` + jsQuote(sel) + `');
  const input = el && (el.tagName === 'INPUT' ? el : el.querySelector('input'));
  if (!input) throw new Error('nothing to type into: ` + jsQuote(sel) + `');
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  input.focus();
  set.call(input, '` + jsQuote(text) + `');
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
})()`)
}

// ---------------------------------------------------------------- data

// buyState is what the buying shots made or found in one demo shop (Prepare
// runs once per width in the same shop, so everything is made once).
type buyState struct {
	// supplier owes a bill on a received order; its returns, credit and
	// agreements are the ones the pages show.
	supplier string
	// returnsDone: the demo returns exist. sentReturn is the Dikirim one with
	// open lines, formLot a lot the return form starts on.
	returnsDone bool
	sentReturn  string
	formLot     string
	// agreementsDone: the demo agreements exist. formProduct / formPrice are
	// the product (name) the Kesepakatan baru shot adds and its price.
	agreementsDone bool
	formProduct    string
	formPrice      int64
}

var buyStates = map[*Shop]*buyState{}

func buyStateOf(s *Shop) *buyState {
	st := buyStates[s]
	if st == nil {
		st = &buyState{}
		buyStates[s] = st
	}
	return st
}

func buyOpt(s *Shop) connect.ClientOption { return connect.WithInterceptors(s.headers()) }

func buyOrders(s *Shop) purchasingifacev1connect.PurchaseOrderServiceClient {
	return purchasingifacev1connect.NewPurchaseOrderServiceClient(http.DefaultClient, s.URL+"/api", buyOpt(s))
}

func buyReturnsClient(s *Shop) purchasingifacev1connect.PurchaseReturnServiceClient {
	return purchasingifacev1connect.NewPurchaseReturnServiceClient(http.DefaultClient, s.URL+"/api", buyOpt(s))
}

func buyBatches(s *Shop) inventoryifacev1connect.BatchServiceClient {
	return inventoryifacev1connect.NewBatchServiceClient(http.DefaultClient, s.URL+"/api", buyOpt(s))
}

func buyAgreementsClient(s *Shop) inventoryifacev1connect.PriceAgreementServiceClient {
	return inventoryifacev1connect.NewPriceAgreementServiceClient(http.DefaultClient, s.URL+"/api", buyOpt(s))
}

// buyOrderIn is the newest restock order of the default warehouse in a status.
func buyOrderIn(ctx context.Context, s *Shop, status purchasingv1.POStatus) (*purchasingv1.PurchaseOrder, error) {
	res, err := buyOrders(s).ListPurchaseOrders(ctx, connect.NewRequest(&purchasingv1.ListPurchaseOrdersRequest{Status: status, Limit: 50}))
	if err != nil {
		return nil, fmt.Errorf("ListPurchaseOrders %s: %w", status, err)
	}
	if len(res.Msg.GetOrders()) == 0 {
		return nil, fmt.Errorf("the demo shop has no restock order in %s", status)
	}
	return res.Msg.GetOrders()[0], nil
}

// buySupplier is a supplier the shop still owes on a received order (one paid
// in part first: its bills tab has both paid and owed).
func buySupplier(ctx context.Context, s *Shop) (string, error) {
	st := buyStateOf(s)
	if st.supplier != "" {
		return st.supplier, nil
	}
	res, err := buyOrders(s).ListPurchaseOrders(ctx, connect.NewRequest(&purchasingv1.ListPurchaseOrdersRequest{
		Status: purchasingv1.POStatus_PO_STATUS_RECEIVED, Limit: 50,
	}))
	if err != nil {
		return "", fmt.Errorf("ListPurchaseOrders RECEIVED: %w", err)
	}
	var owed *purchasingv1.PurchaseOrder
	for _, o := range res.Msg.GetOrders() {
		if o.GetOutstanding() <= 0 {
			continue
		}
		if owed == nil || (o.GetPaidAmount() > 0 && owed.GetPaidAmount() == 0) {
			owed = o
		}
	}
	if owed == nil {
		return "", errors.New("the demo shop owes no supplier on a received order")
	}
	st.supplier = owed.GetSupplierId()
	return st.supplier, nil
}

// buyLots are the supplier's lots in the default warehouse with free stock,
// one per product, skipping the products the Kasir shots sell, by product
// name (so both widths pick the same), each with its product's name filled.
func buyLots(ctx context.Context, s *Shop, supplier string) ([]*inventoryv1.Batch, error) {
	res, err := buyBatches(s).ListBatches(ctx, connect.NewRequest(&inventoryv1.ListBatchesRequest{SupplierId: supplier, OnlyInStock: true, Limit: 200}))
	if err != nil {
		return nil, fmt.Errorf("ListBatches: %w", err)
	}
	sold := map[string]bool{}
	for _, p := range s.products {
		sold[p.GetId()] = true
	}
	// ListBatches leaves product_name empty (only SearchBatches fills it):
	// the names come from the catalog.
	names, err := buyProductNames(ctx, s)
	if err != nil {
		return nil, err
	}
	seen := map[string]bool{}
	var out []*inventoryv1.Batch
	for _, b := range res.Msg.GetBatches() {
		name := names[b.GetProductId()]
		if name == "" || sold[b.GetProductId()] || seen[b.GetProductId()] || b.GetCurrentQuantity()-b.GetHeldQty() < 1 {
			continue
		}
		seen[b.GetProductId()] = true
		b.ProductName = name
		out = append(out, b)
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].GetProductName() < out[j].GetProductName() })
	return out, nil
}

// buyRichestSupplier is the supplier with the most lots buyLots would take.
func buyRichestSupplier(ctx context.Context, s *Shop) (string, []*inventoryv1.Batch, error) {
	res, err := buyBatches(s).ListBatches(ctx, connect.NewRequest(&inventoryv1.ListBatchesRequest{OnlyInStock: true, Limit: 1000}))
	if err != nil {
		return "", nil, fmt.Errorf("ListBatches: %w", err)
	}
	seen := map[string]bool{}
	var ids []string
	for _, b := range res.Msg.GetBatches() {
		if id := b.GetSupplierId(); id != "" && !seen[id] {
			seen[id] = true
			ids = append(ids, id)
		}
	}
	sort.Strings(ids)
	best, bestLots := "", []*inventoryv1.Batch(nil)
	for _, id := range ids {
		lots, err := buyLots(ctx, s, id)
		if err != nil {
			return "", nil, err
		}
		if len(lots) > len(bestLots) {
			best, bestLots = id, lots
		}
	}
	if best == "" {
		return "", nil, errors.New("the demo shop has no supplier with lots in stock")
	}
	return best, bestLots, nil
}

// buyProductNames maps the catalog's product ids to their names.
func buyProductNames(ctx context.Context, s *Shop) (map[string]string, error) {
	products := inventoryifacev1connect.NewProductServiceClient(http.DefaultClient, s.URL+"/api", buyOpt(s))
	res, err := products.ListProducts(ctx, connect.NewRequest(&inventoryv1.ListProductsRequest{Limit: 1000}))
	if err != nil {
		return nil, fmt.Errorf("ListProducts: %w", err)
	}
	out := make(map[string]string, len(res.Msg.GetProducts()))
	for _, p := range res.Msg.GetProducts() {
		out[p.GetId()] = p.GetName()
	}
	return out, nil
}

// buyReturnLine returns one pack of the lot (its smallest unit above the base
// that the free stock holds), else up to two base units.
func buyReturnLine(b *inventoryv1.Batch, reason purchasingv1.ReturnReason, note string) *purchasingv1.SupplierReturnLineInput {
	free := b.GetCurrentQuantity() - b.GetHeldQty()
	var pack *inventoryv1.ProductUnit
	for _, u := range b.GetUnits() {
		if !u.GetActive() || u.GetIsBase() || u.GetFactor() <= 1 || u.GetFactor() > free {
			continue
		}
		if pack == nil || u.GetFactor() < pack.GetFactor() {
			pack = u
		}
	}
	line := &purchasingv1.SupplierReturnLineInput{BatchId: b.GetId(), Reason: reason, Note: note}
	if pack != nil {
		line.Qty = 1
		line.ProductUnitId = pack.GetId()
		return line
	}
	line.Qty = int32(min(free, 2))
	return line
}

// buyReturns makes the demo returns once per shop, all to buySupplier:
//   - a Dikirim one with open lines (the Selesaikan shot),
//   - a Selesai one settled as Uang / kredit kept as Saldo di pemasok, at 90%
//     of its value (credit in Retur & saldo, a little Kerugian retur),
//   - a Disiapkan one when the supplier has lots enough (goods set aside).
func buyReturns(ctx context.Context, s *Shop) (*buyState, error) {
	st := buyStateOf(s)
	if st.returnsDone {
		return st, nil
	}
	sup, err := buySupplier(ctx, s)
	if err != nil {
		return nil, err
	}
	lots, err := buyLots(ctx, s, sup)
	if err != nil {
		return nil, err
	}
	if len(lots) < 2 {
		// The owed supplier has too few lots (the small retail shop): take
		// the supplier with the most free lots instead; the bills shot before
		// this one already used the owed supplier.
		if sup, lots, err = buyRichestSupplier(ctx, s); err != nil {
			return nil, err
		}
		st.supplier = sup
	}
	if len(lots) < 2 {
		return nil, fmt.Errorf("the demo supplier has %d lots with free stock, the return shots need 2", len(lots))
	}
	rc := buyReturnsClient(s)
	create := func(note string, lines ...*purchasingv1.SupplierReturnLineInput) (string, error) {
		r, err := rc.CreateSupplierReturn(ctx, connect.NewRequest(&purchasingv1.CreateSupplierReturnRequest{SupplierId: sup, Note: note, Lines: lines}))
		if err != nil {
			return "", fmt.Errorf("CreateSupplierReturn: %w", err)
		}
		return r.Msg.GetPurchaseReturn().GetId(), nil
	}
	send := func(id string) error {
		if _, err := rc.SendSupplierReturn(ctx, connect.NewRequest(&purchasingv1.SendSupplierReturnRequest{Id: id})); err != nil {
			return fmt.Errorf("SendSupplierReturn: %w", err)
		}
		return nil
	}

	// Dikirim, open: one or two lines.
	aLines := []*purchasingv1.SupplierReturnLineInput{buyReturnLine(lots[0], purchasingv1.ReturnReason_RETURN_REASON_DAMAGED, "Kemasan penyok")}
	if len(lots) >= 3 {
		aLines = append(aLines, buyReturnLine(lots[2], purchasingv1.ReturnReason_RETURN_REASON_NOT_SELLING, ""))
	}
	a, err := create("Diambil sales hari ini", aLines...)
	if err != nil {
		return nil, err
	}
	if err := send(a); err != nil {
		return nil, err
	}

	// Selesai as Saldo di pemasok.
	b, err := create("", buyReturnLine(lots[1], purchasingv1.ReturnReason_RETURN_REASON_DAMAGED, "Segel rusak"))
	if err != nil {
		return nil, err
	}
	if err := send(b); err != nil {
		return nil, err
	}
	got, err := rc.GetPurchaseReturn(ctx, connect.NewRequest(&purchasingv1.GetPurchaseReturnRequest{Id: b}))
	if err != nil {
		return nil, fmt.Errorf("GetPurchaseReturn: %w", err)
	}
	var settle []*purchasingv1.SettleLineInput
	for _, it := range got.Msg.GetPurchaseReturn().GetItems() {
		agreed := it.GetValueAmount() * 9 / 10 / 100 * 100
		if agreed <= 0 {
			agreed = it.GetValueAmount()
		}
		settle = append(settle, &purchasingv1.SettleLineInput{
			ItemId: it.GetId(), Kind: purchasingv1.ReturnSettleKind_RETURN_SETTLE_KIND_MONEY, ValueAmount: agreed,
		})
	}
	if _, err := rc.SettleSupplierReturn(ctx, connect.NewRequest(&purchasingv1.SettleSupplierReturnRequest{
		Id: b, Lines: settle, MoneyForm: purchasingv1.ReturnMoneyForm_RETURN_MONEY_FORM_CREDIT, Note: "Disepakati sales",
	})); err != nil {
		return nil, fmt.Errorf("SettleSupplierReturn: %w", err)
	}

	// Disiapkan: goods set aside, not sent yet.
	if len(lots) >= 4 {
		if _, err := create("", buyReturnLine(lots[3], purchasingv1.ReturnReason_RETURN_REASON_NOT_SELLING, "")); err != nil {
			return nil, err
		}
	}

	st.sentReturn = a
	st.formLot = lots[0].GetId()
	if len(lots) >= 5 {
		st.formLot = lots[4].GetId()
	}
	st.returnsDone = true
	return st, nil
}

// buyUnit is the unit a lot's product is bought in: its biggest active
// purchasable unit, else its biggest active unit.
func buyUnit(b *inventoryv1.Batch) *inventoryv1.ProductUnit {
	var buy, biggest *inventoryv1.ProductUnit
	for _, u := range b.GetUnits() {
		if !u.GetActive() {
			continue
		}
		if biggest == nil || u.GetFactor() > biggest.GetFactor() {
			biggest = u
		}
		if u.GetPurchasable() && (buy == nil || u.GetFactor() > buy.GetFactor()) {
			buy = u
		}
	}
	if buy != nil {
		return buy
	}
	return biggest
}

// buyPackCost is what one unit of the lot cost (the exact pack price when the
// lot carries it for that unit), rounded up to Rp 100.
func buyPackCost(b *inventoryv1.Batch, u *inventoryv1.ProductUnit) int64 {
	f := max(u.GetFactor(), 1)
	cost := b.GetCostPrice() * f
	if b.GetCostPackPrice() > 0 && b.GetCostPackFactor() == f {
		cost = b.GetCostPackPrice()
	}
	return (cost + 99) / 100 * 100
}

// buyAgreements makes the demo price agreements once per shop, all with
// buySupplier: one with no end a little under the last purchase price (the
// red "terakhir beli" line), one ending within 30 days (Segera habis), one
// for half a year. The next product is left for the Kesepakatan baru shot.
func buyAgreements(ctx context.Context, s *Shop) (*buyState, error) {
	st := buyStateOf(s)
	if st.agreementsDone {
		return st, nil
	}
	sup, err := buySupplier(ctx, s)
	if err != nil {
		return nil, err
	}
	lots, err := buyLots(ctx, s, sup)
	if err != nil {
		return nil, err
	}
	var priced []*inventoryv1.Batch
	for _, b := range lots {
		if buyUnit(b) != nil && b.GetCostPrice() > 0 {
			priced = append(priced, b)
		}
	}
	if len(priced) < 2 {
		return nil, fmt.Errorf("the demo supplier has %d priced products, the agreement shots need 2", len(priced))
	}
	ac := buyAgreementsClient(s)
	have, err := ac.ListPriceAgreements(ctx, connect.NewRequest(&inventoryv1.ListPriceAgreementsRequest{SupplierId: sup, IncludeInactive: true, Limit: 200}))
	if err != nil {
		return nil, fmt.Errorf("ListPriceAgreements: %w", err)
	}
	taken := map[string]bool{}
	for _, a := range have.Msg.GetAgreements() {
		taken[a.GetProductId()] = true
	}

	day := func(d int) string { return time.Now().AddDate(0, 0, d).Format("2006-01-02") }
	form := priced[len(priced)-1]
	deals := priced[:len(priced)-1]
	if len(deals) > 3 {
		deals = deals[:3]
		form = priced[3]
	}
	var items []*inventoryv1.PriceAgreementItemInput
	for i, b := range deals {
		if taken[b.GetProductId()] {
			continue
		}
		u := buyUnit(b)
		price := buyPackCost(b, u)
		until := day(180)
		switch i {
		case 0:
			price = max(price*97/100/100*100, 100)
			until = ""
		case 1:
			until = day(12)
		}
		items = append(items, &inventoryv1.PriceAgreementItemInput{
			ProductId: b.GetProductId(), ProductUnitId: u.GetId(), Price: price,
			ValidFrom: day(-30), ValidUntil: until, Note: "Harga sesuai penawaran sales",
		})
	}
	if len(items) > 0 {
		if _, err := ac.CreatePriceAgreements(ctx, connect.NewRequest(&inventoryv1.CreatePriceAgreementsRequest{SupplierId: sup, Items: items})); err != nil {
			return nil, fmt.Errorf("CreatePriceAgreements: %w", err)
		}
	}
	st.formProduct = form.GetProductName()
	st.formPrice = buyPackCost(form, buyUnit(form))
	st.agreementsDone = true
	return st, nil
}
