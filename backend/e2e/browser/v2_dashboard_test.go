package browser

import (
	"context"
	"regexp"
	"strings"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	posv1 "github.com/justmart/backend/gen/pos_iface/v1"
	purchasingv1 "github.com/justmart/backend/gen/purchasing_iface/v1"
)

// Dasbor (/) and Analitik (/analytics) of frontend_v2. Sales are seeded over
// the API today: the API stamps a sale with the moment it completes, so "sales
// last week" cannot be back-dated; the tests prove the figures with today's
// sales (and the 7-day period that holds them). The figures are the event-fed
// metrics (a sale reaches them a moment later), so every check waits for its
// number to appear.

// dashLine is one line of a sale seeded by dashSell.
type dashLine struct {
	p   *inventoryv1.Product
	qty int32
}

// dashSell completes one cash sale of lines as the caller of c and returns it.
func dashSell(t *testing.T, c *Clients, lines ...dashLine) *posv1.Sale {
	t.Helper()
	ctx := context.Background()
	sale := rpc(c.Sales.StartSale(ctx, connect.NewRequest(&posv1.StartSaleRequest{}))).Must(t, "StartSale").GetSale()
	for _, l := range lines {
		sale = rpc(c.Sales.AddItem(ctx, connect.NewRequest(&posv1.AddItemRequest{
			SaleId: sale.GetId(), ProductId: l.p.GetId(), Qty: l.qty,
		}))).Must(t, "AddItem").GetSale()
	}
	return rpc(c.Sales.CompleteSale(ctx, connect.NewRequest(&posv1.CompleteSaleRequest{
		SaleId: sale.GetId(), PaymentSource: posv1.PaymentSource_PAYMENT_SOURCE_CASH, PaidAmount: sale.GetTotal(),
	}))).Must(t, "CompleteSale").GetSale()
}

// dashMoney is a whole-rupiah amount as the pages print it in full ("Rp
// 37.500"; the space may be a no-break one), as an assertion pattern.
func dashMoney(n int64) string { return "/Rp.?" + rp(n) + "/" }

// dashSentPO seeds a restock order of p from a new supplier and sends it, so
// "PO menunggu barang" has something to show. Returns the order.
func dashSentPO(t *testing.T, s *Shop, p *inventoryv1.Product, m string) *purchasingv1.PurchaseOrder {
	t.Helper()
	ctx := context.Background()
	sup := s.Supplier(t, "DS"+m, "Pemasok Dasbor "+m)
	o := rpc(s.As.POs.CreatePurchaseOrder(ctx, connect.NewRequest(&purchasingv1.CreatePurchaseOrderRequest{
		SupplierId: sup.GetId(),
		Items:      []*purchasingv1.PurchaseOrderItemInput{{ProductId: p.GetId(), OrderedQty: 10, PackCostPrice: 7000}},
	}))).Must(t, "CreatePurchaseOrder").GetOrder()
	return rpc(s.As.POs.SendPurchaseOrder(ctx, connect.NewRequest(&purchasingv1.SendPurchaseOrderRequest{Id: o.GetId()}))).
		Must(t, "SendPurchaseOrder").GetOrder()
}

// dashBox is an element's box in CSS pixels.
type dashBox struct{ X, Y, W, H float64 }

// dashBoxes returns the boxes of the elements a CSS selector matches.
func dashBoxes(t *testing.T, p *san_e2e.Page, selector string) []dashBox {
	t.Helper()
	var out []dashBox
	p.Evaluate(`(() => [...document.querySelectorAll(`+dashJS(selector)+`)].map(e => { const r = e.getBoundingClientRect(); return {X: r.x, Y: r.y, W: r.width, H: r.height}; }))()`, &out)
	return out
}

// jsString quotes s as a JavaScript string literal.
func dashJS(s string) string {
	return "'" + strings.NewReplacer(`\`, `\\`, `'`, `\'`, "\n", `\n`).Replace(s) + "'"
}

// dashChartRows reads the rows of a bar chart's value table (the screen-reader
// copy of its bars): label and value per bar.
func dashChartRows(t *testing.T, p *san_e2e.Page, testID string) [][]string {
	t.Helper()
	var rows [][]string
	p.Evaluate(`(() => [...document.querySelectorAll('[data-testid="`+testID+`"] [data-testid="bar-chart-table"] tbody tr')].map(tr => [...tr.children].map(c => c.textContent.trim())))()`, &rows)
	return rows
}

// acceptance: DASH-7
func TestV2Dash_OwnerDashboard(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	a := s.Product(t, "DA-"+m, "Obat Dasbor A "+m, "pcs", 12500)
	b := s.Product(t, "DB-"+m, "Obat Dasbor B "+m, "pcs", 40000)
	s.Stock(t, a, "DA-L"+m, 50, 8000)
	s.Stock(t, b, "DB-L"+m, 50, 30000)
	dashSell(t, s.As, dashLine{a, 2})
	dashSell(t, s.As, dashLine{b, 1})
	// Today: revenue 25 000 + 40 000, cost 16 000 + 30 000, 2 sales.
	const revenue, profit = int64(65000), int64(19000)
	po := dashSentPO(t, s, a, m)

	p := s.OwnerPage(t)
	p.Goto("/")
	tiles := p.TestID("owner-tiles").CSS(`[data-testid="stat"]`)
	san_e2e.Expect(tiles).ToHaveCount(4)
	san_e2e.Expect(tiles.Filter("Pendapatan")).ToContainText(dashMoney(revenue))
	san_e2e.Expect(tiles.Filter("Profit")).ToContainText(dashMoney(profit))
	san_e2e.Expect(tiles.Filter("Transaksi")).ToContainText("/Transaksi\\s*2\\b/")
	// The best sellers of today hold both products.
	san_e2e.Expect(p.TestID("best-sellers")).ToContainText("Obat Dasbor A " + m)

	// The period: 7 days holds the same sales (none before today can be seeded).
	p.Role("button", "/^Periode: Hari ini$/").Click()
	p.Role("menuitemradio", "7 hari terakhir").Click()
	p.ExpectURL(`[?&]period=week`)
	san_e2e.Expect(p.Role("button", "/^Periode: 7 hari terakhir$/")).ToBeVisible()
	san_e2e.Expect(tiles.Filter("Pendapatan")).ToContainText(dashMoney(revenue))
	san_e2e.Expect(tiles.Filter("Pendapatan")).ToContainText("vs 7 hari sebelumnya")

	// The tiles equal Analitik's for the same period (7 days).
	p.Goto("/analytics")
	p.Role("button", "/^Periode: /").Click()
	p.Role("menuitemradio", "7 hari terakhir").Click()
	san_e2e.Expect(p.TestID("tile-sales")).ToContainText(dashMoney(revenue))
	san_e2e.Expect(p.TestID("tile-profit")).ToContainText(dashMoney(profit))

	// Perlu tindakan: the sent order waits for its goods; its line opens the
	// list on Dikirim, where the order is.
	p.Goto("/")
	todo := p.TestID("todo-poWaiting")
	san_e2e.Expect(todo).ToContainText("PO menunggu barang")
	san_e2e.Expect(todo).ToContainText("/\\b1\\b/")
	todo.Click()
	p.ExpectURL(`/purchasing\?q=sent$`)
	san_e2e.Expect(p.Text(po.GetPoNo()).First()).ToBeVisible()

	// Phone: the tiles two by two, Perlu tindakan above the 7-day chart.
	ph := s.OwnerPage(t, Phone())
	ph.Goto("/")
	san_e2e.Expect(ph.TestID("owner-tiles").CSS(`[data-testid="stat"]`).Filter("Pendapatan")).ToContainText("/Rp.?65.?rb/")
	NoSideScroll(t, ph)
	box := dashBoxes(t, ph, `[data-testid="owner-tiles"] > [data-testid="stat"]`)
	if len(box) != 4 {
		t.Fatalf("phone: %d tiles, want 4", len(box))
	}
	sameRow := func(i, j int) bool { return dashAbs(box[i].Y-box[j].Y) < 2 }
	sameCol := func(i, j int) bool { return dashAbs(box[i].X-box[j].X) < 2 }
	if !sameRow(0, 1) || !sameRow(2, 3) || !sameCol(0, 2) || !sameCol(1, 3) || box[2].Y <= box[0].Y {
		t.Fatalf("phone: the tiles are not 2 x 2: %+v", box)
	}
	todoBox := ph.Role("heading", "Perlu tindakan").BoundingBox()
	chartBox := ph.Role("heading", "Pendapatan 7 hari").BoundingBox()
	if todoBox.Y >= chartBox.Y {
		t.Fatalf("phone: Perlu tindakan (y=%v) is not above the chart (y=%v)", todoBox.Y, chartBox.Y)
	}
}

func dashAbs(f float64) float64 {
	if f < 0 {
		return -f
	}
	return f
}

// acceptance: DASH-10
func TestV2Dash_CashierDashboard(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	a := s.Product(t, "DC-"+m, "Obat Kasir "+m, "pcs", 12500)
	s.Stock(t, a, "DC-L"+m, 50, 8000)
	u := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir Dasbor "+m)
	tok := s.Login(t, u.Email, u.Password)
	dashSell(t, s.Clients(tok), dashLine{a, 2}) // the cashier's own: 25 000
	dashSell(t, s.As, dashLine{a, 4})           // the owner's: 50 000, not theirs

	p := s.Page(t, tok, s.MainWarehouse)
	p.Goto("/")
	san_e2e.Expect(p.Role("heading", "Halo, Kasir Dasbor "+m)).ToBeVisible()
	tiles := p.TestID("cashier-tiles").CSS(`[data-testid="stat"]`)
	mine := tiles.Filter("Penjualan saya hari ini")
	san_e2e.Expect(mine).ToContainText(dashMoney(25000))
	san_e2e.Expect(mine).ToContainText("1 transaksi")
	san_e2e.Expect(tiles.Filter("Item terjual")).ToContainText("/Item terjual\\s*2\\b/")
	// Per hour today: the bars run to the current hour, the last one holds
	// the cashier's 25 000 (never the owner's 50 000).
	san_e2e.Expect(p.Role("heading", "Penjualan saya per jam")).ToBeVisible()
	hours := dashChartRows(t, p, "shift-chart")
	if len(hours) == 0 || !regexp.MustCompile(`^\d\d$`).MatchString(hours[len(hours)-1][0]) || !strings.Contains(hours[len(hours)-1][1], "25") {
		t.Fatalf("hourly chart rows %v: want hours ending with this hour at Rp 25 rb", hours)
	}
	for _, r := range hours {
		if strings.Contains(strings.Join(r, " "), "50") || strings.Contains(strings.Join(r, " "), "75") {
			t.Fatalf("the cashier's hourly chart shows someone else's sales: %v", hours)
		}
	}

	// 7 days: per day, still their own sales only.
	p.Role("button", "/^Periode: Hari ini$/").Click()
	p.Role("menuitemradio", "7 hari terakhir").Click()
	san_e2e.Expect(tiles.Filter("Penjualan saya 7 hari terakhir")).ToContainText(dashMoney(25000))
	san_e2e.Expect(p.Role("heading", "Penjualan saya per hari")).ToBeVisible()
	var days [][]string
	for i := 0; i < 50; i++ {
		if days = dashChartRows(t, p, "shift-chart"); len(days) == 7 {
			break
		}
		p.Evaluate(`new Promise(r => setTimeout(r, 100))`, nil)
	}
	if len(days) != 7 || !strings.Contains(days[6][1], "25") {
		t.Fatalf("daily chart rows %v: want 7 days, today last at Rp 25 rb", days)
	}

	// Phone: the big Buka kasir sits right above the bottom bar.
	ph := s.Page(t, tok, s.MainWarehouse, Phone())
	ph.Goto("/")
	bar := ph.TestID("open-pos-bar")
	san_e2e.Expect(bar.Role("link", "Buka kasir")).ToBeVisible()
	NoSideScroll(t, ph)
	pos := bar.BoundingBox()
	bottom := ph.TestID("bottom-bar").BoundingBox()
	if pos.Y+pos.Height > bottom.Y+1 || bottom.Y-(pos.Y+pos.Height) > 4 {
		t.Fatalf("Buka kasir bar %+v does not sit on the bottom bar %+v", pos, bottom)
	}
}

// acceptance: ANA-8
func TestV2Dash_AnalyticsScreen(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	a := s.Product(t, "AA-"+m, "Obat Analitik A "+m, "pcs", 12500)
	b := s.Product(t, "AB-"+m, "Obat Analitik B "+m, "pcs", 40000)
	s.Stock(t, a, "AA-L"+m, 50, 8000)
	s.Stock(t, b, "AB-L"+m, 50, 30000)
	dashSell(t, s.As, dashLine{a, 2}, dashLine{b, 1}) // A: 2 for 25 000, B: 1 for 40 000
	const revenue, profit = int64(65000), int64(19000)

	// Dasbor today first (it also waits for the sale to reach the metrics).
	p := s.OwnerPage(t)
	p.Goto("/")
	dash := p.TestID("owner-tiles").CSS(`[data-testid="stat"]`)
	san_e2e.Expect(dash.Filter("Pendapatan")).ToContainText(dashMoney(revenue))
	san_e2e.Expect(dash.Filter("Profit")).ToContainText(dashMoney(profit))

	p.Goto("/analytics")
	san_e2e.Expect(p.Role("heading", "Analitik")).ToBeVisible()
	// The period: Hari ini, the tiles equal the Dasbor's.
	p.Role("button", "/^Periode: 14 hari terakhir/").Click()
	p.Role("menuitemradio", "Hari ini").Click()
	san_e2e.Expect(p.Role("button", "/^Periode: Hari ini/")).ToBeVisible()
	san_e2e.Expect(p.TestID("tile-sales")).ToContainText(dashMoney(revenue))
	san_e2e.Expect(p.TestID("tile-profit")).ToContainText(dashMoney(profit))
	san_e2e.Expect(p.TestID("tile-cost")).ToContainText(dashMoney(revenue - profit))

	// Grouping: per week; then the same numbers as a table.
	p.Role("button", "Minggu").Click()
	san_e2e.Expect(p.Role("button", "Minggu")).ToBeChecked()
	san_e2e.Expect(p.Text("Terjual dan profit per minggu")).ToBeVisible()
	p.Role("button", "Tabel").Click()
	table := p.TestID("analytics-table")
	san_e2e.Expect(table.CSS("th").Filter("Minggu").First()).ToBeVisible()
	san_e2e.Expect(table).ToContainText(dashMoney(revenue))

	// Produk view: sorted by value, then by units sold.
	p.Role("tab", "Produk").Click()
	p.ExpectURL(`[?&]view=products`)
	rows := p.TestID("analytics-table").Role("row", "").Filter("Obat Analitik")
	san_e2e.Expect(rows).ToHaveCount(2)
	san_e2e.Expect(rows.First()).ToContainText("Obat Analitik B " + m)
	qty := p.TestID("analytics-table").CSS("th").Filter("/^Terjual/")
	qty.Role("button", "").Click()
	san_e2e.Expect(qty).ToHaveAttr("aria-sort", "/^(ascending|descending)$/")
	if qty.Attr("aria-sort") == "ascending" {
		san_e2e.Expect(rows.First()).ToContainText("Obat Analitik B " + m)
	} else {
		san_e2e.Expect(rows.First()).ToContainText("Obat Analitik A " + m)
	}

	// Ekspor CSV: the file the browser is handed holds the rows on show.
	p.Evaluate(`(() => {
		window.__dashCsv = [];
		const make = URL.createObjectURL.bind(URL);
		URL.createObjectURL = (b) => { window.__dashCsv.push(b); return make(b); };
		const click = HTMLAnchorElement.prototype.click;
		HTMLAnchorElement.prototype.click = function () { if (this.download) { window.__dashFile = this.download; return; } return click.call(this); };
		return true;
	})()`, nil)
	p.Role("button", "Lainnya").Click()
	p.Role("menuitem", "Ekspor CSV").Click()
	san_e2e.Expect(p.Text("2 baris diekspor")).ToBeVisible()
	var csv struct{ Name, Text string }
	p.Evaluate(`(async () => ({Name: window.__dashFile || "", Text: window.__dashCsv.length ? await window.__dashCsv[0].text() : ""}))()`, &csv)
	if !strings.HasSuffix(csv.Name, ".csv") || !strings.Contains(csv.Name, "produk") ||
		!strings.Contains(csv.Text, "Obat Analitik A "+m) || !strings.Contains(csv.Text, "Obat Analitik B "+m) {
		t.Fatalf("export: file %q with %q", csv.Name, csv.Text)
	}

	// A product row opens the product.
	rows.Filter("Obat Analitik A " + m).Click()
	p.ExpectURL(`/products/` + regexp.QuoteMeta(a.GetId()) + `$`)

	// Phone: the views are chips and the rows cards.
	ph := s.OwnerPage(t, Phone())
	ph.Goto("/analytics")
	chips := ph.Role("group", "Tampilan")
	san_e2e.Expect(chips.Role("button", "Harian")).ToHaveAttr("aria-pressed", "true")
	san_e2e.Expect(ph.Role("tab", "Produk")).ToHaveCount(0)
	chips.Role("button", "Produk").Click()
	san_e2e.Expect(chips.Role("button", "Produk")).ToHaveAttr("aria-pressed", "true")
	cards := ph.TestID("data-cards")
	san_e2e.Expect(cards).ToContainText("Obat Analitik A " + m)
	san_e2e.Expect(cards).ToContainText("Obat Analitik B " + m)
	san_e2e.Expect(ph.TestID("analytics-table").Role("table", "")).ToHaveCount(0)
	NoSideScroll(t, ph)
}
