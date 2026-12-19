package browser

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	posv1 "github.com/justmart/backend/gen/pos_iface/v1"
	settingsv1 "github.com/justmart/backend/gen/settings_iface/v1"
)

// The restaurant's checkout, card R3: the service charge (Servis, the shop's
// income), Bagi bayar (one bill paid cash + QRIS + card) and the Bayar nanti
// flow (Kirim ke dapur, the Belum bayar tab). Helpers carry the prefix chk.

// chkDish seeds a plain menu item (no recipe) with stock in MAIN.
func chkDish(t *testing.T, s *Shop, m, code, name string, price int64) *inventoryv1.Product {
	t.Helper()
	p := s.Product(t, "CK"+m+code, name+" "+m, "porsi", price)
	s.Stock(t, p, "LK"+m+code, 50, price/3)
	return p
}

// chkSettings stores the service charge and the counter flow over the API.
func chkSettings(t *testing.T, s *Shop, bp int32, flow settingsv1.CounterFlow) {
	t.Helper()
	rpc(s.As.Settings.SetCheckoutSettings(context.Background(), connect.NewRequest(&settingsv1.SetCheckoutSettingsRequest{
		Settings: &settingsv1.CheckoutSettings{ServiceChargeBp: bp, CounterFlow: flow},
	}))).Must(t, "SetCheckoutSettings")
}

// chkSettle lets a dialog, sheet or toast finish animating before a shot.
func chkSettle() { time.Sleep(600 * time.Millisecond) }

// chkAdd puts one of dish in the till's cart by searching it (a tile of the
// Kasir resto, card R5).
func chkAdd(p *san_e2e.Page, dish *inventoryv1.Product) {
	tillPick(p, dish, "porsi")
	san_e2e.Expect(p.TestID("line-" + dish.GetSku())).ToBeVisible()
}

// acceptance: RESTO-45
func TestV2Resto_ServiceChargeAndSplitPayment(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	m := marker()
	dish := chkDish(t, s, m, "NG", "Nasi Goreng", 110000)

	// The owner sets Servis 5% in Pengaturan ▸ Servis & pembayaran.
	p := s.OwnerPage(t)
	p.Goto("/settings?section=checkout")
	field := p.TestID("set-service")
	san_e2e.Expect(field).ToBeVisible()
	field.Fill("5")
	san_e2e.Expect(p.Text("/kena servis/").First()).ToBeVisible()
	restoShot(p, "resto-settings-checkout-1280")
	p.Role("button", "Simpan").First().Click()
	san_e2e.Expect(p.Text("Servis & pembayaran disimpan").First()).ToBeVisible()
	ph := s.OwnerPage(t, Phone())
	ph.Goto("/settings?section=checkout")
	san_e2e.Expect(ph.TestID("set-service")).ToHaveValue("5")
	NoSideScroll(t, ph)
	restoShot(ph, "resto-settings-checkout-390")

	// The Kasir's bill carries the Servis line: 110.000 + 5% = 115.500.
	cashier := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir "+m, Warehouse{ID: s.MainWarehouse})
	k := s.Page(t, s.Login(t, cashier.Email, cashier.Password), s.MainWarehouse)
	k.Goto("/pos")
	chkAdd(k, dish)
	san_e2e.Expect(k.TestID("total-service")).ToContainText("Servis 5%")
	san_e2e.Expect(k.TestID("total-service")).ToContainText("/" + rp(5500) + "/")
	san_e2e.Expect(k.TestID("total-total")).ToContainText("/" + rp(115500) + "/")

	// Bagi bayar: 60.000 cash handed over for a 50.000 cash part, the rest QRIS.
	k.TestID("pos-split-open").Click()
	split := k.TestID("pos-split")
	san_e2e.Expect(split).ToBeVisible()
	split.TestID("split-0-amount").Fill("50000")
	san_e2e.Expect(split.TestID("split-1-amount")).ToHaveValue("65.500")
	split.TestID("split-0-received").Fill("60000")
	san_e2e.Expect(split.TestID("split-change")).ToContainText("/" + rp(10000) + "/")
	chkSettle()
	restoShot(k, "resto-pos-split-1280")
	split.TestID("split-pay").Click()
	done := k.TestID("pos-done")
	san_e2e.Expect(done).ToBeVisible()
	san_e2e.Expect(done.TestID("pos-done-change")).ToContainText("/" + rp(10000) + "/")

	sales := rpc(s.As.Sales.ListSales(context.Background(), connect.NewRequest(&posv1.ListSalesRequest{
		Status: posv1.SaleStatus_SALE_STATUS_COMPLETED, Limit: 10,
	}))).Must(t, "ListSales").GetSales()
	if len(sales) != 1 || sales[0].GetTotal() != 115500 || sales[0].GetServiceCharge() != 5500 ||
		sales[0].GetPaymentSource() != posv1.PaymentSource_PAYMENT_SOURCE_SPLIT {
		t.Fatalf("sales %v: want one split sale of 115.500 with 5.500 servis", sales)
	}

	// The order page shows the Servis line and each part.
	p.Goto("/orders/" + sales[0].GetId())
	totals := p.TestID("sale-totals")
	san_e2e.Expect(totals).ToContainText("Servis 5%")
	san_e2e.Expect(totals).ToContainText("Bayar (Tunai)")
	san_e2e.Expect(totals).ToContainText("Bayar (QRIS)")
	san_e2e.Expect(totals).ToContainText("/" + rp(60000) + "/")
	restoShot(p, "resto-order-split-1280")

	// On a phone the split dialog opens from the Bayar screen.
	kp := s.Page(t, s.Login(t, cashier.Email, cashier.Password), s.MainWarehouse, Phone())
	kp.Goto("/pos")
	tillPick(kp, dish, "porsi")
	kp.TestID("kasir-view-order").Click()
	san_e2e.Expect(kp.TestID("total-service")).ToBeVisible()
	kp.TestID("kasir-to-pay").Click()
	kp.TestID("pos-split-open").Click()
	san_e2e.Expect(kp.TestID("pos-split")).ToBeVisible()
	chkSettle()
	restoShot(kp, "resto-pos-split-390")
}

// acceptance: RESTO-46
func TestV2Resto_PayLaterSendsAndPaysFromBelumBayar(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	m := marker()
	chkSettings(t, s, 0, settingsv1.CounterFlow_COUNTER_FLOW_PAY_LATER)
	kopi := chkDish(t, s, m, "KS", "Es Kopi Susu", 27000)
	teh := chkDish(t, s, m, "TL", "Es Teh Leci", 18000)
	cashier := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir "+m, Warehouse{ID: s.MainWarehouse})
	tok := s.Login(t, cashier.Email, cashier.Password)

	k := s.Page(t, tok, s.MainWarehouse)
	k.Goto("/pos")
	san_e2e.Expect(k.TestID("tab-waiting")).ToBeVisible()
	chkAdd(k, kopi)
	k.TestID("order-name").Fill("Budi")
	san_e2e.Expect(k.TestID("pos-finish").IncludeHidden()).ToHaveCount(0) // sent first, paid later
	restoShot(k, "resto-pos-paylater-new-1280")
	k.TestID("pos-send").Click()
	san_e2e.Expect(k.Text("A-001 dikirim ke dapur").First()).ToBeVisible()

	// A second order, sent with F8.
	chkAdd(k, teh)
	k.TestID("order-name").Fill("Meja luar")
	k.Press("F8")
	san_e2e.Expect(k.Text("A-002 dikirim ke dapur").First()).ToBeVisible()

	// Belum bayar: both, the one waiting longest first.
	k.TestID("tab-waiting").Click()
	list := k.TestID("open-orders")
	san_e2e.Expect(list.TestID("open-A-001")).ToContainText("Budi")
	san_e2e.Expect(list.TestID("open-A-002")).ToContainText("Meja luar")
	san_e2e.Expect(list.TestID("open-A-001")).ToContainText("Di dapur")
	san_e2e.Expect(k.TestID("tab-waiting")).ToContainText("2")
	restoShot(k, "resto-pos-belum-bayar-1280")

	// Tap Budi's order: it opens in the till to be paid.
	list.TestID("open-A-001").Click()
	san_e2e.Expect(k.TestID("order-queue")).ToContainText("A-001")
	san_e2e.Expect(k.TestID("line-" + kopi.GetSku())).ToBeVisible()
	k.TestID("pay-cash").Click()
	k.TestID("pos-paid").Fill("30000")
	k.TestID("pos-finish").Click()
	san_e2e.Expect(k.TestID("pos-done")).ToBeVisible()
	k.TestID("pos-next").Click()
	k.TestID("tab-waiting").Click()
	san_e2e.Expect(k.TestID("open-orders").TestID("open-A-002")).ToBeVisible()
	san_e2e.Expect(k.TestID("open-A-001").IncludeHidden()).ToHaveCount(0)

	got := rpc(s.As.Sales.ListOpenOrders(context.Background(), connect.NewRequest(&posv1.ListOpenOrdersRequest{}))).Must(t, "ListOpenOrders")
	if got.GetTotal() != 1 || got.GetOrders()[0].GetOrderName() != "Meja luar" {
		t.Fatalf("open orders after paying A-001: %v", got.GetOrders())
	}

	// Phone: Belum bayar is in the Kasir's menu; a new order ends in Kirim ke dapur.
	kp := s.Page(t, tok, s.MainWarehouse, Phone())
	kp.Goto("/pos")
	kp.TestID("kasir-more").Click()
	kp.TestID("kasir-waiting").Click()
	san_e2e.Expect(kp.TestID("open-A-002")).ToBeVisible()
	chkSettle()
	restoShot(kp, "resto-pos-belum-bayar-390")
	kp.TestID("kasir-back").Click()
	tillPick(kp, kopi, "porsi")
	kp.TestID("kasir-view-order").Click()
	san_e2e.Expect(kp.TestID("pos-send")).ToBeVisible()
	chkSettle()
	restoShot(kp, "resto-pos-paylater-new-390")
}

// acceptance: RESTO-47
func TestV2Retail_NoSplitNoOpenOrders(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	p := s.Product(t, "RT"+m, "Sabun "+m, "pcs", 5000)
	s.Stock(t, p, "LR"+m, 10, 3000)

	// The API: open orders and the checkout settings are not a shop's.
	_, err := s.As.Settings.GetCheckoutSettings(context.Background(), connect.NewRequest(&settingsv1.GetCheckoutSettingsRequest{}))
	if connect.CodeOf(err) != connect.CodeUnimplemented {
		t.Fatalf("GetCheckoutSettings in a shop: %v, want Unimplemented", err)
	}
	_, err = s.As.Sales.ListOpenOrders(context.Background(), connect.NewRequest(&posv1.ListOpenOrdersRequest{}))
	if connect.CodeOf(err) != connect.CodeUnimplemented {
		t.Fatalf("ListOpenOrders in a shop: %v, want Unimplemented", err)
	}

	// The till: no Bagi bayar, no tabs; Pengaturan has no such section.
	k := s.OwnerPage(t)
	k.Goto("/pos")
	k.TestID("pos-search").Fill(p.GetName())
	k.TestID("result-" + p.GetSku() + "-pcs").Click()
	san_e2e.Expect(k.TestID("line-" + p.GetSku())).ToBeVisible()
	san_e2e.Expect(k.TestID("pos-finish")).ToBeVisible()
	san_e2e.Expect(k.TestID("pos-split-open").IncludeHidden()).ToHaveCount(0)
	san_e2e.Expect(k.TestID("tab-waiting").IncludeHidden()).ToHaveCount(0)
	k.Goto("/settings?section=checkout")
	san_e2e.Expect(k.TestID("set-service").IncludeHidden()).ToHaveCount(0)
}
