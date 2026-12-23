package browser

import (
	"context"
	"net/http"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	posv1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/gen/pos_iface/v1/posifacev1connect"
)

// Meja, card R7 (mockups resto_meja_1 + resto_split_1): areas and tables, a
// table's open bill, dishes added through the Kasir resto's screens ending in
// "Kirim ke dapur", Pisah bill per menu and Bagi rata, each bill paid on its
// own, the Pelayan's phone (no Bayar) and Pengaturan > Meja & area. Helpers
// carry the prefix mej.

func mejTables(s *Shop, token string) posifacev1connect.TableServiceClient {
	return posifacev1connect.NewTableServiceClient(http.DefaultClient, s.URL+"/api", connect.WithInterceptors(bearer(token)))
}

type mejFloor struct {
	area      string
	tables    map[string]string // name -> id
	nasi, teh *inventoryv1.Product
}

// mejSeed: area Dalam with tables 1..4, Nasi Goreng (36.000) and Es Teh
// (18.000) in stock.
func mejSeed(t *testing.T, s *Shop, m string) mejFloor {
	t.Helper()
	ctx := context.Background()
	tc := mejTables(s, s.Owner.Access)
	f := mejFloor{tables: map[string]string{}}
	f.area = rpc(tc.CreateArea(ctx, connect.NewRequest(&posv1.CreateAreaRequest{Name: "Dalam"}))).Must(t, "CreateArea").GetArea().GetId()
	for _, n := range []string{"1", "2", "3", "4"} {
		f.tables[n] = rpc(tc.CreateTable(ctx, connect.NewRequest(&posv1.CreateTableRequest{AreaId: f.area, Name: n, Seats: 4}))).Must(t, "CreateTable").GetTable().GetId()
	}
	dish := func(sku, name string, price int64) *inventoryv1.Product {
		p := rpc(s.As.Products.CreateProduct(ctx, connect.NewRequest(&inventoryv1.CreateProductRequest{Sku: sku + m, Name: name + " " + m, Unit: "porsi", UnitPrice: price}))).Must(t, "CreateProduct").GetProduct()
		s.Stock(t, p, "L"+sku+m, 50, 9000)
		return p
	}
	f.nasi = dish("NG", "Nasi Goreng", 36000)
	f.teh = dish("ET", "Es Teh", 18000)
	return f
}

// mejOpenWithDishes opens a table over the API with qty of each dish.
func mejOpenWithDishes(t *testing.T, s *Shop, table string, guests int32, lines map[*inventoryv1.Product]int32) *posv1.Sale {
	t.Helper()
	ctx := context.Background()
	bill := rpc(mejTables(s, s.Owner.Access).OpenTable(ctx, connect.NewRequest(&posv1.OpenTableRequest{TableId: table, GuestCount: guests}))).Must(t, "OpenTable").GetBills()[0]
	for p, q := range lines {
		rpc(s.As.Sales.AddItem(ctx, connect.NewRequest(&posv1.AddItemRequest{SaleId: bill.GetId(), ProductId: p.GetId(), Qty: q}))).Must(t, "AddItem")
	}
	return bill
}

// acceptance: RESTO-82
func TestV2Resto_MejaOpenAddSplitPay(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	m := marker()
	f := mejSeed(t, s, m)
	cashier := s.User(t, authv1.Role_ROLE_CASHIER, "Dewi "+m, Warehouse{ID: s.MainWarehouse})
	p := s.Page(t, s.Login(t, cashier.Email, cashier.Password), s.MainWarehouse)
	p.Goto("/tables")

	// A free table opens with its guests.
	san_e2e.Expect(p.TestID("table-4")).ToHaveAttr("data-state", "free")
	san_e2e.Expect(p.TestID("table-4")).ToContainText("Kosong")
	p.TestID("table-4").Click()
	dlg := p.Role("dialog", "Buka meja 4")
	san_e2e.Expect(dlg).ToBeVisible()
	dlg.TestID("guests-plus").Click()
	san_e2e.Expect(dlg.TestID("guests-value")).ToHaveText("3")
	dlg.Role("button", "Buka meja").Click()
	san_e2e.Expect(p.TestID("table-head")).ToContainText("Meja 4")
	san_e2e.Expect(p.TestID("table-head")).ToContainText("3 tamu")
	san_e2e.Expect(p.TestID("table-4")).ToHaveAttr("data-state", "taken")

	// Tambah menu: the Kasir resto's grid; Kirim ke dapur brings us back.
	p.TestID("bill-add").Click()
	san_e2e.Expect(p.TestID("table-order-head")).ToContainText("Meja 4")
	tillPick(p, f.nasi, "porsi")
	san_e2e.Expect(p.TestID("line-" + f.nasi.GetSku())).ToBeVisible()
	tillPick(p, f.nasi, "porsi")
	tillPick(p, f.teh, "porsi")
	san_e2e.Expect(p.TestID("line-" + f.teh.GetSku())).ToBeVisible()
	san_e2e.Expect(p.TestID("pos-send")).ToContainText("Kirim ke dapur")
	p.TestID("pos-send").Click()
	san_e2e.Expect(p.TestID("meja-panel")).ToContainText("Di dapur")
	san_e2e.Expect(p.TestID("bill-total")).ToContainText("/" + rp(2*36000+18000) + "/")
	chkSettle()
	restoShot(p, "resto-meja-1280")

	// Pisah bill per menu: one Nasi Goreng to Bill B.
	p.TestID("bill-split").Click()
	split := p.TestID("split-dialog")
	san_e2e.Expect(split).ToBeVisible()
	split.TestID("split-out-" + f.nasi.GetName()).Click()
	san_e2e.Expect(split.TestID("split-new-total")).ToContainText("/" + rp(36000) + "/")
	chkSettle()
	restoShot(p, "resto-split-1280")
	split.TestID("split-submit").Click()
	san_e2e.Expect(p.TestID("bill-tab-B")).ToBeVisible()
	san_e2e.Expect(p.TestID("table-4")).ToContainText("2 bill")

	// Each bill paid on its own: B with QRIS, A in cash. The table is free
	// once the last is paid.
	p.TestID("bill-tab-B").Click()
	p.TestID("bill-pay").Click()
	pay := p.TestID("pay-dialog")
	san_e2e.Expect(pay.TestID("pay-amount")).ToContainText("/" + rp(36000) + "/")
	pay.TestID("pay-qris").Click()
	pay.Role("button", "/^Bayar Rp/").Click()
	san_e2e.Expect(p.TestID("bill-tab-B")).ToHaveCount(0)
	san_e2e.Expect(p.TestID("table-4")).ToHaveAttr("data-state", "taken")
	p.TestID("bill-pay").Click()
	pay = p.TestID("pay-dialog")
	pay.TestID("pay-exact").Click()
	pay.Role("button", "/^Bayar Rp/").Click()
	san_e2e.Expect(p.TestID("table-4")).ToHaveAttr("data-state", "free")

	sales := rpc(s.As.Sales.ListSales(context.Background(), connect.NewRequest(&posv1.ListSalesRequest{Status: posv1.SaleStatus_SALE_STATUS_COMPLETED, Limit: 10}))).Must(t, "ListSales").GetSales()
	if len(sales) != 2 {
		t.Fatalf("want 2 paid bills, got %d", len(sales))
	}
	for _, sl := range sales {
		got := rpc(s.As.Sales.GetSale(context.Background(), connect.NewRequest(&posv1.GetSaleRequest{Id: sl.GetId()}))).Must(t, "GetSale").GetSale()
		if got.GetTableId() != f.tables["4"] || got.GetOrderType() != posv1.OrderType_ORDER_TYPE_DINE_IN {
			t.Errorf("bill %s: table %q type %v", got.GetBillLabel(), got.GetTableId(), got.GetOrderType())
		}
	}
}

// acceptance: RESTO-83
func TestV2Resto_PelayanPhone(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	m := marker()
	f := mejSeed(t, s, m)
	mejOpenWithDishes(t, s, f.tables["1"], 2, map[*inventoryv1.Product]int32{f.teh: 2})
	waiter := s.User(t, authv1.Role_ROLE_WAITER, "Andi "+m, Warehouse{ID: s.MainWarehouse})
	tok := s.Login(t, waiter.Email, waiter.Password)
	p := s.Page(t, tok, s.MainWarehouse, Phone())
	p.Goto("/")
	p.ExpectURL("/tables")
	san_e2e.Expect(p.TestID("meja")).ToHaveAttr("data-view", "floor")
	san_e2e.Expect(p.TestID("table-1")).ToHaveAttr("data-state", "taken")
	chkSettle()
	restoShot(p, "resto-meja-waiter-390")

	// Open table 2, add a Nasi Goreng, send it to the kitchen.
	p.TestID("table-2").Click()
	p.Role("dialog", "Buka meja 2").Role("button", "Buka meja").Click()
	san_e2e.Expect(p.TestID("meja")).ToHaveAttr("data-view", "table")
	san_e2e.Expect(p.TestID("bill-pay")).ToHaveCount(0) // a Pelayan never takes money
	p.TestID("bill-add").Click()
	p.TestID("tile-" + f.nasi.GetSku()).Click()
	p.TestID("kasir-view-order").Click()
	san_e2e.Expect(p.TestID("kasir-title")).ToContainText("Meja 2")
	san_e2e.Expect(p.TestID("kasir-type")).ToHaveCount(0)
	p.TestID("pos-send").Click()
	san_e2e.Expect(p.TestID("meja")).ToHaveAttr("data-view", "table")
	san_e2e.Expect(p.TestID("table-summary")).ToContainText("1 di dapur")
	san_e2e.Expect(p.TestID("bill-line-" + f.nasi.GetName())).ToContainText("Di dapur")

	// Bagi rata on a phone (the split window is full screen).
	p.TestID("table-menu").Click()
	p.TestID("menu-split").Click()
	p.TestID("split-equal").Click()
	san_e2e.Expect(p.TestID("equal-list")).ToContainText("Bill B")
	chkSettle()
	restoShot(p, "resto-split-equal-390")
	p.Press("Escape")

	// Minta bill: the till sees it on the table's card.
	p.TestID("bill-ask").Click()
	san_e2e.Expect(p.TestID("bill-ask")).ToBeDisabled()
	chkSettle()
	restoShot(p, "resto-meja-table-390")
	floor := rpc(mejTables(s, s.Owner.Access).GetFloor(context.Background(), connect.NewRequest(&posv1.GetFloorRequest{}))).Must(t, "GetFloor")
	for _, tb := range floor.GetTables() {
		if tb.GetName() == "2" && (!tb.GetBillRequested() || tb.GetWaiterName() != "Andi "+m || tb.GetUnsentCount() != 0) {
			t.Errorf("table 2: %+v", tb)
		}
	}

	// The server refuses the Pelayan's money RPCs.
	bills := rpc(mejTables(s, tok.Access).GetTable(context.Background(), connect.NewRequest(&posv1.GetTableRequest{TableId: f.tables["2"]}))).Must(t, "GetTable").GetBills()
	waiterSales := posifacev1connect.NewSaleServiceClient(http.DefaultClient, s.URL+"/api", connect.WithInterceptors(bearer(tok.Access)))
	_, err := waiterSales.CompleteSale(context.Background(), connect.NewRequest(&posv1.CompleteSaleRequest{SaleId: bills[0].GetId(), PaymentSource: posv1.PaymentSource_PAYMENT_SOURCE_NON_CASH}))
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Errorf("CompleteSale as a Pelayan: %v, want PermissionDenied", err)
	}
	_, err = waiterSales.PayBillPart(context.Background(), connect.NewRequest(&posv1.PayBillPartRequest{SaleId: bills[0].GetId(), Method: posv1.TenderMethod_TENDER_METHOD_CASH}))
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Errorf("PayBillPart as a Pelayan: %v, want PermissionDenied", err)
	}
}

// acceptance: RESTO-84
func TestV2Resto_MejaBagiRataPartByPart(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	m := marker()
	f := mejSeed(t, s, m)
	mejOpenWithDishes(t, s, f.tables["3"], 3, map[*inventoryv1.Product]int32{f.nasi: 2, f.teh: 1}) // 90.000
	p := s.OwnerPage(t)
	p.Goto("/tables?t=" + f.tables["3"])
	san_e2e.Expect(p.TestID("table-head")).ToContainText("Meja 3")

	p.TestID("bill-split").Click()
	split := p.TestID("split-dialog")
	split.TestID("split-equal").Click()
	san_e2e.Expect(split.TestID("parts-value")).ToHaveText("3") // as many as the guests
	san_e2e.Expect(split.TestID("equal-list")).ToContainText("/" + rp(30000) + "/")
	san_e2e.Expect(split.TestID("equal-note")).ToContainText("Pas dibagi 3")
	chkSettle()
	restoShot(p, "resto-split-equal-1280")
	split.TestID("equal-submit").Click()
	san_e2e.Expect(p.TestID("bill-parts")).ToContainText("Dibagi 3")
	san_e2e.Expect(p.TestID("bill-pay")).ToContainText("/" + rp(30000) + "/")

	for i, method := range []string{"pay-qris", "pay-card", "pay-cash"} {
		p.TestID("bill-pay").Click()
		pay := p.TestID("pay-dialog")
		san_e2e.Expect(pay).ToContainText("Bagian")
		pay.TestID(method).Click()
		if method == "pay-cash" {
			pay.TestID("pay-received").Fill("50000")
			san_e2e.Expect(pay.TestID("pay-change")).ToContainText("/" + rp(20000) + "/")
		}
		pay.Role("button", "/^Bayar Rp/").Click()
		if i < 2 {
			san_e2e.Expect(p.TestID("part-" + string(rune('1'+i)))).ToContainText("Lunas")
			san_e2e.Expect(p.TestID("bill-add")).ToBeDisabled() // the bill is frozen
		}
	}
	san_e2e.Expect(p.TestID("table-3")).ToHaveAttr("data-state", "free")
	sales := rpc(s.As.Sales.ListSales(context.Background(), connect.NewRequest(&posv1.ListSalesRequest{Status: posv1.SaleStatus_SALE_STATUS_COMPLETED, Limit: 10}))).Must(t, "ListSales").GetSales()
	if len(sales) != 1 {
		t.Fatalf("want 1 sale, got %d", len(sales))
	}
	got := rpc(s.As.Sales.GetSale(context.Background(), connect.NewRequest(&posv1.GetSaleRequest{Id: sales[0].GetId()}))).Must(t, "GetSale").GetSale()
	if got.GetPaymentSource() != posv1.PaymentSource_PAYMENT_SOURCE_SPLIT || len(got.GetTenders()) != 3 || got.GetPaidAmount() != 30000+30000+50000 {
		t.Errorf("sale: source %v tenders %d paid %d", got.GetPaymentSource(), len(got.GetTenders()), got.GetPaidAmount())
	}
}

// acceptance: RESTO-85
func TestV2Resto_SettingsMejaArea(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	p := s.OwnerPage(t)
	p.Goto("/tables")
	san_e2e.Expect(p.TestID("meja-empty")).ToBeVisible()
	p.TestID("meja-setup").Click()
	p.TestID("setup-area-name").Fill("Teras")
	p.TestID("setup-area-add").Click()
	area := p.TestID("setup-area-Teras")
	san_e2e.Expect(area).ToBeVisible()
	san_e2e.Expect(area.TestID("setup-table-name")).ToHaveValue("1")
	area.TestID("setup-table-add").Click()
	san_e2e.Expect(area.TestID("setup-table-1")).ToContainText("4 kursi")
	area.TestID("setup-table-name").Fill("T2")
	area.TestID("setup-table-seats").Fill("6")
	area.TestID("setup-table-add").Click()
	san_e2e.Expect(area.TestID("setup-table-T2")).ToContainText("6 kursi")
	p.TestID("setup-long").Fill("120")
	p.TestID("setup-long-save").Click()
	chkSettle()
	restoShot(p, "resto-settings-meja-1280")

	// An area with tables cannot go.
	area.TestID("setup-area-delete").Click()
	p.Role("alertdialog", "").Role("button", "Hapus").Click()
	san_e2e.Expect(p.Text("Area Teras masih punya 2 meja: pindahkan atau hapus mejanya dulu.").First()).ToBeVisible()

	floor := rpc(mejTables(s, s.Owner.Access).GetFloor(context.Background(), connect.NewRequest(&posv1.GetFloorRequest{}))).Must(t, "GetFloor")
	if len(floor.GetTables()) != 2 || floor.GetOpenTooLongMinutes() != 120 {
		t.Errorf("floor: %d tables, %d min", len(floor.GetTables()), floor.GetOpenTooLongMinutes())
	}

	// The floor shows it.
	p.Goto("/tables")
	san_e2e.Expect(p.TestID("table-T2")).ToContainText("6 kursi")

	ph := s.Page(t, s.Owner, s.MainWarehouse, Phone())
	ph.Goto("/settings?section=tables")
	san_e2e.Expect(ph.TestID("setup-area-Teras")).ToBeVisible()
	chkSettle()
	restoShot(ph, "resto-settings-meja-390")
}
