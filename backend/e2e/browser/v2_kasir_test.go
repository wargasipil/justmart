package browser

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	posv1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// The Kasir resto, card R5 (mockup resto_kasir_1): the restaurant pack's own
// till at /pos. A menu grid by category (Habis, Sisa N, the count already in
// the bill), the order's queue number, name and type, one payment method or
// Bagi bayar, and "Bayar & kirim ke dapur"; on a phone Menu -> Pesanan ->
// Bayar. Helpers carry the prefix kas.

// tillPick finds a product at the till and adds one: a tile in the Kasir
// resto, a search row in core's cashier.
func tillPick(p *san_e2e.Page, dish *inventoryv1.Product, unit string) {
	p.TestID("pos-search").Fill(dish.GetName())
	var resto bool
	p.Evaluate(`!!document.querySelector('[data-kasir="resto"]')`, &resto)
	if resto {
		p.TestID("tile-" + dish.GetSku()).Click()
	} else {
		p.TestID("result-" + dish.GetSku() + "-" + unit).Click()
	}
}

// kasMenu seeds the mockup's counter: Kopi (Es Kopi Susu from a recipe with
// beans for 3 portions, Americano stocked, Matcha Latte sold out) and
// Makanan (Nasi Goreng with a required Level pedas).
type kasMenu struct {
	kopi, americano, matcha, nasi *inventoryv1.Product
	kopiCat, makanCat             string
}

func kasSeed(t *testing.T, s *Shop, m string) kasMenu {
	t.Helper()
	ctx := context.Background()
	cats := retCategories(s)
	cat := func(name string) string {
		return rpc(cats.CreateCategory(ctx, connect.NewRequest(&inventoryv1.CreateCategoryRequest{Name: name + " " + m}))).Must(t, "CreateCategory").GetCategory().GetId()
	}
	dish := func(sku, name string, price int64, category string) *inventoryv1.Product {
		return rpc(s.As.Products.CreateProduct(ctx, connect.NewRequest(&inventoryv1.CreateProductRequest{
			Sku: sku + m, Name: name + " " + m, Unit: "porsi", UnitPrice: price, CategoryId: category,
		}))).Must(t, "CreateProduct "+name).GetProduct()
	}
	var k kasMenu
	k.kopiCat, k.makanCat = cat("Kopi"), cat("Makanan")
	k.kopi = dish("KS", "Es Kopi Susu", 22000, k.kopiCat)
	beans := restoIngredient(t, s, "BN"+m, "Biji kopi "+m, "g")
	s.Stock(t, beans, "LB"+m, 54, 120)
	rcpLine(t, s, k.kopi, beans, 18) // 54 g / 18 g = 3 portions: "Sisa 3"
	k.americano = dish("AM", "Americano", 20000, k.kopiCat)
	s.Stock(t, k.americano, "LA"+m, 40, 6000)
	k.matcha = dish("MT", "Matcha Latte", 28000, k.kopiCat)
	s.Stock(t, k.matcha, "LM"+m, 40, 9000)
	rpc(rcpRecipes(s).SetSoldOut(ctx, connect.NewRequest(&inventoryv1.SetSoldOutRequest{ProductId: k.matcha.GetId(), SoldOut: true}))).Must(t, "SetSoldOut")
	k.nasi = dish("NG", "Nasi Goreng", 32000, k.makanCat)
	s.Stock(t, k.nasi, "LN"+m, 40, 9000)
	level := optGroup(t, s, k.nasi, "Level pedas", true, 1)
	optOption(t, s, level, "Level 1", 0, false)
	optOption(t, s, level, "Level 3", 0, false)
	return k
}

// kasInView: the element's box is inside the window (no scrolling needed).
func kasInView(t *testing.T, p *san_e2e.Page, testID string) {
	t.Helper()
	var ok bool
	p.Evaluate(`(() => { const e = document.querySelector('[data-testid="`+testID+`"]'); if (!e) return false; const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight && r.right <= window.innerWidth; })()`, &ok)
	if !ok {
		t.Errorf("%s is not in view without scrolling", testID)
	}
}

// acceptance: RESTO-69
func TestV2Resto_KasirCounterPayFirst(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	m := marker()
	menu := kasSeed(t, s, m)
	cashier := s.User(t, authv1.Role_ROLE_CASHIER, "Dewi "+m, Warehouse{ID: s.MainWarehouse})
	k := s.Page(t, s.Login(t, cashier.Email, cashier.Password), s.MainWarehouse)
	k.Goto("/pos")

	// The grid: Habis greyed, Sisa 3, a chip per category with its count.
	san_e2e.Expect(k.TestID("tile-"+menu.matcha.GetSku())).ToHaveAttr("data-state", "soldOut")
	san_e2e.Expect(k.TestID("tile-badge-" + menu.matcha.GetSku())).ToContainText("Habis")
	san_e2e.Expect(k.TestID("tile-badge-" + menu.kopi.GetSku())).ToContainText("Sisa 3")
	san_e2e.Expect(k.TestID("tile-" + menu.nasi.GetSku())).ToContainText("ada pilihan")
	chips := k.TestID("kasir-chips")
	san_e2e.Expect(chips).ToContainText("Semua")
	k.Role("radio", "/^Kopi "+m+"/").Click()
	san_e2e.Expect(k.TestID("tile-" + menu.nasi.GetSku())).ToHaveCount(0)
	san_e2e.Expect(k.TestID("tile-" + menu.americano.GetSku())).ToBeVisible()
	k.Role("radio", "/^Semua/").Click()
	san_e2e.Expect(k.TestID("tile-" + menu.nasi.GetSku())).ToBeVisible()

	// Two Americano, an Es Kopi Susu, a Nasi Goreng Level 3 (options dialog).
	k.TestID("tile-" + menu.americano.GetSku()).Click()
	san_e2e.Expect(k.TestID("line-" + menu.americano.GetSku())).ToBeVisible()
	k.TestID("tile-" + menu.americano.GetSku()).Click()
	san_e2e.Expect(k.TestID("tile-count-" + menu.americano.GetSku())).ToHaveText("2")
	san_e2e.Expect(k.TestID("order-queue")).ToHaveText("A-001")
	k.TestID("tile-" + menu.kopi.GetSku()).Click()
	san_e2e.Expect(k.TestID("line-" + menu.kopi.GetSku())).ToBeVisible()
	k.TestID("tile-" + menu.nasi.GetSku()).Click()
	dlg := k.TestID("pos-options")
	san_e2e.Expect(dlg).ToBeVisible()
	dlg.TestID("pos-option-Level 3").Click()
	dlg.TestID("pos-options-submit").Click()
	san_e2e.Expect(k.TestID("line-options-" + menu.nasi.GetSku())).ToContainText("Level 3")

	// Bawa pulang (F3 steps the type), the name, the total.
	k.Press("F3")
	san_e2e.Expect(k.TestID("type-takeaway")).ToHaveAttr("aria-checked", "true")
	k.TestID("order-name").Fill("Rina")
	k.TestID("order-name").Press("Enter")
	total := int64(2*20000 + 22000 + 32000)
	san_e2e.Expect(k.TestID("total-total")).ToContainText("/" + rp(total) + "/")
	san_e2e.Expect(k.TestID("pos-finish")).ToContainText("Bayar & kirim ke dapur")

	// The pay block is in view at 1280x720 without scrolling.
	kasInView(t, k, "pos-finish")
	kasInView(t, k, "pay-cash")
	k.TestID("quick-2").Click() // the round amounts after Uang pas: 95.000, 100.000
	san_e2e.Expect(k.TestID("pos-change")).ToContainText("/" + rp(100000-total) + "/")
	chkSettle()
	restoShot(k, "resto-kasir-1280")
	k.Press("F8")
	san_e2e.Expect(k.TestID("pos-done")).ToBeVisible()
	k.TestID("pos-next").Click()
	san_e2e.Expect(k.TestID("kasir-bill-empty")).ToBeVisible()

	sales := rpc(s.As.Sales.ListSales(context.Background(), connect.NewRequest(&posv1.ListSalesRequest{
		Status: posv1.SaleStatus_SALE_STATUS_COMPLETED, Limit: 10,
	}))).Must(t, "ListSales").GetSales()
	if len(sales) != 1 {
		t.Fatalf("sales %v: want one", sales)
	}
	got := rpc(s.As.Sales.GetSale(context.Background(), connect.NewRequest(&posv1.GetSaleRequest{Id: sales[0].GetId()}))).Must(t, "GetSale").GetSale()
	if got.GetTotal() != total || got.GetQueueNo() != 1 || got.GetOrderName() != "Rina" ||
		got.GetOrderType() != posv1.OrderType_ORDER_TYPE_TAKEAWAY || got.GetPaymentSource() != posv1.PaymentSource_PAYMENT_SOURCE_CASH ||
		got.GetPaidAmount() != 100000 || len(got.GetTenders()) != 1 {
		t.Fatalf("sale %v: want A-001 Rina, Bawa pulang, cash 100.000 of %d", got, total)
	}
	for _, it := range got.GetItems() {
		if it.GetFiredQty() != it.GetQty() {
			t.Errorf("line %s: fired %d of %d, want all sent to the kitchen", it.GetProductName(), it.GetFiredQty(), it.GetQty())
		}
	}
	// The next order is A-002, Makan di sini again; tapping Habis adds nothing.
	k.TestID("tile-" + menu.americano.GetSku()).Click()
	san_e2e.Expect(k.TestID("order-queue")).ToHaveText("A-002")
	san_e2e.Expect(k.TestID("type-dineIn")).ToHaveAttr("aria-checked", "true")
	k.TestID("tile-" + menu.matcha.GetSku()).Click()
	san_e2e.Expect(k.Text("/sedang habis/").First()).ToBeVisible()
	san_e2e.Expect(k.TestID("line-" + menu.matcha.GetSku())).ToHaveCount(0)
}

// acceptance: RESTO-70
func TestV2Resto_KasirSoldOutSwitchAndQris(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	m := marker()
	menu := kasSeed(t, s, m)
	cashier := s.User(t, authv1.Role_ROLE_CASHIER, "Dewi "+m, Warehouse{ID: s.MainWarehouse})
	k := s.Page(t, s.Login(t, cashier.Email, cashier.Password), s.MainWarehouse)
	k.Goto("/pos")

	// The cashier marks Americano Habis from its tile, then available again.
	k.TestID("tile-menu-" + menu.americano.GetSku()).Click()
	k.TestID("tile-soldout-" + menu.americano.GetSku()).Click()
	san_e2e.Expect(k.TestID("tile-"+menu.americano.GetSku())).ToHaveAttr("data-state", "soldOut")
	k.TestID("tile-" + menu.americano.GetSku()).Click()
	san_e2e.Expect(k.TestID("line-" + menu.americano.GetSku())).ToHaveCount(0)
	k.TestID("tile-menu-" + menu.matcha.GetSku()).Click()
	k.TestID("tile-soldout-" + menu.matcha.GetSku()).Click()
	san_e2e.Expect(k.TestID("tile-"+menu.matcha.GetSku())).ToHaveAttr("data-state", "ok")
	got := rpc(s.As.Products.GetProduct(context.Background(), connect.NewRequest(&inventoryv1.GetProductRequest{Id: menu.americano.GetId()}))).Must(t, "GetProduct").GetProduct()
	if !got.GetSoldOut() {
		t.Fatal("Americano is not sold out after the Kasir's switch")
	}

	// Matcha paid with QRIS alone: a non-cash sale whose tender says QRIS.
	k.TestID("tile-" + menu.matcha.GetSku()).Click()
	san_e2e.Expect(k.TestID("line-" + menu.matcha.GetSku())).ToBeVisible()
	k.TestID("pay-qris").Click()
	san_e2e.Expect(k.TestID("pos-paid")).ToHaveCount(0)
	k.TestID("pos-finish").Click()
	san_e2e.Expect(k.TestID("pos-done")).ToBeVisible()
	sales := rpc(s.As.Sales.ListSales(context.Background(), connect.NewRequest(&posv1.ListSalesRequest{Limit: 10}))).Must(t, "ListSales").GetSales()
	if len(sales) != 1 {
		t.Fatalf("sales %v: want one", sales)
	}
	sale := rpc(s.As.Sales.GetSale(context.Background(), connect.NewRequest(&posv1.GetSaleRequest{Id: sales[0].GetId()}))).Must(t, "GetSale").GetSale()
	if sale.GetPaymentSource() != posv1.PaymentSource_PAYMENT_SOURCE_NON_CASH || len(sale.GetTenders()) != 1 ||
		sale.GetTenders()[0].GetMethod() != posv1.TenderMethod_TENDER_METHOD_QRIS || sale.GetOrderType() != posv1.OrderType_ORDER_TYPE_DINE_IN {
		t.Fatalf("sale %v: want non-cash with one QRIS tender, Makan di sini", sale)
	}
}

// acceptance: RESTO-71
func TestV2Resto_KasirPhoneMenuOrderPay(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	m := marker()
	menu := kasSeed(t, s, m)
	cashier := s.User(t, authv1.Role_ROLE_CASHIER, "Dewi "+m, Warehouse{ID: s.MainWarehouse})
	kp := s.Page(t, s.Login(t, cashier.Email, cashier.Password), s.MainWarehouse, Phone())
	kp.Goto("/pos")

	// Menu: tap two dishes; the bar says how many and the total.
	kp.TestID("tile-" + menu.americano.GetSku()).Click()
	san_e2e.Expect(kp.TestID("tile-count-" + menu.americano.GetSku())).ToHaveText("1")
	kp.TestID("tile-" + menu.kopi.GetSku()).Click()
	bar := kp.TestID("kasir-view-order")
	san_e2e.Expect(bar).ToContainText("/2.*Lihat pesanan.*" + rp(42000) + "/")
	san_e2e.Expect(kp.TestID("kasir-title")).ToContainText("A-001")
	NoSideScroll(t, kp)
	chkSettle()
	restoShot(kp, "resto-kasir-menu-390")

	// Pesanan: the type, the name, the lines.
	bar.Click()
	san_e2e.Expect(kp.TestID("kasir-order")).ToBeVisible()
	san_e2e.Expect(kp.TestID("kasir-title")).ToContainText("Pesanan A-001")
	kp.TestID("type-ojol").Click()
	san_e2e.Expect(kp.TestID("type-ojol")).ToHaveAttr("aria-checked", "true")
	kp.TestID("order-name").Fill("Pak Ojol")
	kp.TestID("order-name").Press("Enter")
	san_e2e.Expect(kp.TestID("line-" + menu.kopi.GetSku())).ToBeVisible()
	NoSideScroll(t, kp)
	chkSettle()
	restoShot(kp, "resto-kasir-order-390")

	// Bayar: Tunai, Uang pas, then the ticket goes to the kitchen.
	kp.TestID("kasir-to-pay").Click()
	san_e2e.Expect(kp.TestID("kasir-paysheet")).ToContainText("Ojol")
	kp.TestID("quick-0").Click()
	san_e2e.Expect(kp.TestID("pos-change")).ToContainText("/" + rp(0) + "/")
	NoSideScroll(t, kp)
	chkSettle()
	restoShot(kp, "resto-kasir-pay-390")
	kp.TestID("pos-finish").Click()
	san_e2e.Expect(kp.TestID("pos-done")).ToBeVisible()

	sales := rpc(s.As.Sales.ListSales(context.Background(), connect.NewRequest(&posv1.ListSalesRequest{Limit: 10}))).Must(t, "ListSales").GetSales()
	if len(sales) != 1 {
		t.Fatalf("sales %v: want one", sales)
	}
	sale := rpc(s.As.Sales.GetSale(context.Background(), connect.NewRequest(&posv1.GetSaleRequest{Id: sales[0].GetId()}))).Must(t, "GetSale").GetSale()
	if sale.GetOrderType() != posv1.OrderType_ORDER_TYPE_OJOL || sale.GetOrderName() != "Pak Ojol" || sale.GetTotal() != 42000 {
		t.Fatalf("sale %v: want Ojol, Pak Ojol, 42.000", sale)
	}
}
