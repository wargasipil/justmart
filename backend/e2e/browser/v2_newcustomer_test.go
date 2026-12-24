package browser

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	customerv1 "github.com/justmart/backend/gen/customer_iface/v1"
	financev1 "github.com/justmart/backend/gen/finance_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	posv1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// Card CU1: "+ Pelanggan baru" in the Kasir's "Pilih pelanggan", and a Tempo
// sale with no uang muka to a customer made right there. Helpers carry the
// prefix cu.

// cuShop is a shop with one product in stock (Gula, 18.000 a kg).
func cuShop(t *testing.T, opts ...ShopOption) (*Shop, *inventoryv1.Product, string) {
	t.Helper()
	s := NewShop(t, append([]ShopOption{V2()}, opts...)...)
	m := marker()
	gula := s.Product(t, "GL"+m, "Gula Pasir "+m, "kg", 18000)
	s.Stock(t, gula, "LG"+m, 50, 14000)
	return s, gula, m
}

// cuAdd puts one of p in the till's cart (core cashier).
func cuAdd(p *san_e2e.Page, prod *inventoryv1.Product) {
	search := p.TestID("pos-search")
	search.Fill(prod.GetSku())
	san_e2e.Expect(p.TestID("result-" + prod.GetSku() + "-kg")).ToBeVisible()
	search.Press("Enter")
}

// cuOpenPicker opens "Pilih pelanggan" and types q in its search.
func cuOpenPicker(p *san_e2e.Page, q string) san_e2e.Locator {
	p.TestID("pos-pick-customer").Click()
	cd := p.TestID("pos-customer-dialog")
	san_e2e.Expect(cd).ToBeVisible()
	if q != "" {
		cd.Role("searchbox", "Cari nama atau no. HP").Fill(q)
	}
	return cd
}

// cuCustomers lists the shop's customers whose name or phone matches q.
func cuCustomers(t *testing.T, s *Shop, q string) []*customerv1.Customer {
	t.Helper()
	return rpc(s.As.Customers.ListCustomers(context.Background(), connect.NewRequest(&customerv1.ListCustomersRequest{
		Query: q, Limit: 50,
	}))).Must(t, "ListCustomers").GetCustomers()
}

// cuDraft is the till's open cart (the one DRAFT sale).
func cuDraft(t *testing.T, s *Shop) *posv1.Sale {
	t.Helper()
	r := rpc(s.As.Sales.ListSales(context.Background(), connect.NewRequest(&posv1.ListSalesRequest{
		Status: posv1.SaleStatus_SALE_STATUS_DRAFT, Limit: 10,
	}))).Must(t, "ListSales")
	if len(r.GetSales()) != 1 {
		t.Fatalf("want 1 draft sale, got %d", len(r.GetSales()))
	}
	return r.GetSales()[0]
}

// cuCreateFromPicker is the whole flow: the search finds no one, "+
// Pelanggan baru" opens the form with the name pre-filled, a phone is typed,
// Simpan picks the new customer for the cart.
func cuCreateFromPicker(t *testing.T, p *san_e2e.Page, name, phone, shot string) {
	t.Helper()
	cd := cuOpenPicker(p, name)
	san_e2e.Expect(cd).ToContainText("Tidak ada pelanggan yang cocok")
	if shot != "" {
		chkSettle()
		stinShot(p, shot+"-picker")
	}
	cd.TestID("pos-customer-new").Click()
	dlg := p.Role("dialog", "Pelanggan baru")
	san_e2e.Expect(dlg).ToBeVisible()
	san_e2e.Expect(cd).ToBeHidden()
	san_e2e.Expect(dlg.CSS(`input[name="name"]`)).ToHaveValue(name)
	dlg.CSS(`input[name="phone"]`).Fill(phone)
	if shot != "" {
		chkSettle()
		stinShot(p, shot+"-form")
	}
	dlg.Role("button", "Simpan").Click()
	san_e2e.Expect(dlg).ToBeHidden()
	san_e2e.Expect(p.TestID("pos-customer-dialog")).ToBeHidden()
}

// acceptance: POS-28
func TestV2Pos_NewCustomerFromPicker(t *testing.T) {
	t.Parallel()
	s, gula, m := cuShop(t)
	p := s.OwnerPage(t)
	p.Goto("/pos")
	cuAdd(p, gula)
	san_e2e.Expect(p.TestID("line-" + gula.GetSku())).ToBeVisible()

	name, phone := "Bu Tini "+m, "0813"+m[len(m)-6:]
	cuCreateFromPicker(t, p, name, phone, "cu-pos28-1280")
	san_e2e.Expect(p.TestID("pos-customer")).ToContainText(name)

	// Created once, with the phone, and on the cart.
	found := cuCustomers(t, s, name)
	if len(found) != 1 || found[0].GetPhone() != phone {
		t.Fatalf("customers named %q: %v, want one with phone %s", name, found, phone)
	}
	if got := cuDraft(t, s).GetCustomerId(); got != found[0].GetId() {
		t.Fatalf("cart customer %q, want the new customer %q", got, found[0].GetId())
	}

	// It is in the Pelanggan list.
	p.Goto("/customers")
	san_e2e.Expect(p.Text(name).First()).ToBeVisible()
}

// acceptance: POS-30
func TestV2Pos_NewCustomerCancelKeepsSearch(t *testing.T) {
	t.Parallel()
	s, gula, m := cuShop(t)
	p := s.OwnerPage(t)
	p.Goto("/pos")
	cuAdd(p, gula)

	// A number typed in the search goes to Telepon.
	num := "0899" + m[len(m)-6:]
	cd := cuOpenPicker(p, num)
	cd.TestID("pos-customer-new").Click()
	dlg := p.Role("dialog", "Pelanggan baru")
	san_e2e.Expect(dlg).ToBeVisible()
	san_e2e.Expect(dlg.CSS(`input[name="phone"]`)).ToHaveValue(num)
	san_e2e.Expect(dlg.CSS(`input[name="name"]`)).ToHaveValue("")
	chkSettle()
	stinShot(p, "cu-pos30-form-phone-1280")

	// Batal: back to the picker, the search still there, nobody made.
	dlg.Role("button", "Batal").Click()
	san_e2e.Expect(dlg).ToBeHidden()
	san_e2e.Expect(cd).ToBeVisible()
	san_e2e.Expect(cd.Role("searchbox", "Cari nama atau no. HP")).ToHaveValue(num)
	if n := len(cuCustomers(t, s, "")); n != 0 {
		t.Fatalf("%d customers after Batal, want 0", n)
	}
	if got := cuDraft(t, s).GetCustomerId(); got != "" {
		t.Fatalf("cart customer %q after Batal, want none", got)
	}
}

// acceptance: POS-31
func TestV2Pos_NewCustomerNeedsAName(t *testing.T) {
	t.Parallel()
	s, gula, _ := cuShop(t)
	p := s.OwnerPage(t)
	p.Goto("/pos")
	cuAdd(p, gula)

	cd := cuOpenPicker(p, "")
	cd.TestID("pos-customer-new").Click()
	dlg := p.Role("dialog", "Pelanggan baru")
	san_e2e.Expect(dlg).ToBeVisible()
	dlg.Role("button", "Simpan").Click()
	san_e2e.Expect(dlg).ToContainText("Wajib diisi")
	san_e2e.Expect(dlg).ToBeVisible()
	chkSettle()
	stinShot(p, "cu-pos31-name-required-1280")
	if n := len(cuCustomers(t, s, "")); n != 0 {
		t.Fatalf("%d customers after an empty name, want 0", n)
	}
	if got := cuDraft(t, s).GetCustomerId(); got != "" {
		t.Fatalf("cart customer %q after an empty name, want none", got)
	}
}

// acceptance: POS-32
func TestV2Pos_CashierCreatesCustomerAtTill(t *testing.T) {
	t.Parallel()
	s, gula, m := cuShop(t)
	cashier := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir Ani "+m)
	p := s.Page(t, s.Login(t, cashier.Email, cashier.Password), s.MainWarehouse)
	p.Goto("/pos")
	cuAdd(p, gula)
	san_e2e.Expect(p.TestID("line-" + gula.GetSku())).ToBeVisible()

	name := "Pak Darto " + m
	cuCreateFromPicker(t, p, name, "0816"+m[len(m)-6:], "")
	san_e2e.Expect(p.TestID("pos-customer")).ToContainText(name)
	found := cuCustomers(t, s, name)
	if len(found) != 1 || cuDraft(t, s).GetCustomerId() != found[0].GetId() {
		t.Fatalf("customers %v: want the cashier's new customer on the cart", found)
	}
}

// acceptance: POS-33
func TestV2Resto_KasirNewCustomerWaiterNotShown(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	m := marker()
	menu := kasSeed(t, s, m)
	cashier := s.User(t, authv1.Role_ROLE_CASHIER, "Dewi "+m, Warehouse{ID: s.MainWarehouse})
	k := s.Page(t, s.Login(t, cashier.Email, cashier.Password), s.MainWarehouse)
	k.Goto("/pos")
	k.TestID("tile-" + menu.americano.GetSku()).Click()
	san_e2e.Expect(k.TestID("line-" + menu.americano.GetSku())).ToBeVisible()

	// "..." > Pelanggan opens the same picker; + Pelanggan baru works there.
	k.TestID("order-menu").Click()
	k.Role("menuitem", "Pilih pelanggan").Click()
	cd := k.TestID("pos-customer-dialog")
	san_e2e.Expect(cd).ToBeVisible()
	name := "Rina " + m
	cd.Role("searchbox", "Cari nama atau no. HP").Fill(name)
	san_e2e.Expect(cd.TestID("pos-customer-new")).ToBeVisible()
	chkSettle()
	stinShot(k, "cu-pos33-resto-picker-1280")
	cd.TestID("pos-customer-new").Click()
	dlg := k.Role("dialog", "Pelanggan baru")
	san_e2e.Expect(dlg.CSS(`input[name="name"]`)).ToHaveValue(name)
	dlg.Role("button", "Simpan").Click()
	san_e2e.Expect(dlg).ToBeHidden()
	san_e2e.Expect(cd).ToBeHidden()
	found := cuCustomers(t, s, name)
	if len(found) != 1 || cuDraft(t, s).GetCustomerId() != found[0].GetId() {
		t.Fatalf("customers %v: want the new customer on the Kasir resto's bill", found)
	}

	// A Pelayan never reaches the Kasir: /pos sends them to Meja, and no
	// screen of theirs offers the button.
	waiter := s.User(t, authv1.Role_ROLE_WAITER, "Pelayan Budi "+m, Warehouse{ID: s.MainWarehouse})
	w := s.Page(t, s.Login(t, waiter.Email, waiter.Password), s.MainWarehouse)
	w.Goto("/pos")
	w.ExpectURL(`/tables$`)
	san_e2e.Expect(w.TestID("pos-customer-new")).ToHaveCount(0)
	san_e2e.Expect(w.TestID("pos-customer-dialog")).ToHaveCount(0)
}

// acceptance: POS-34
func TestV2Pos_NewCustomerOnPhone(t *testing.T) {
	t.Parallel()
	s, gula, m := cuShop(t)
	cashier := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir HP "+m)
	p := s.Page(t, s.Login(t, cashier.Email, cashier.Password), s.MainWarehouse, Phone())
	p.Goto("/pos")
	ps := p.TestID("pos-search")
	san_e2e.Expect(ps).ToBeVisible()
	ps.Fill(gula.GetSku())
	ps.Press("Enter")
	san_e2e.Expect(p.TestID("pos-cart-bar")).ToContainText("/" + rp(18000) + "/")
	p.TestID("pos-cart-bar").Click()
	sheet := p.TestID("pos-cart-sheet")
	san_e2e.Expect(sheet).ToBeVisible()
	san_e2e.Expect(sheet.TestID("line-" + gula.GetSku())).ToBeVisible()

	name := "Bu Sari " + m
	cd := cuOpenPicker(p, name)
	san_e2e.Expect(cd.TestID("pos-customer-new")).ToBeVisible()
	NoSideScroll(t, p)
	chkSettle()
	stinShot(p, "cu-pos34-picker-390")
	cd.TestID("pos-customer-new").Click()
	dlg := p.Role("dialog", "Pelanggan baru")
	san_e2e.Expect(dlg).ToBeVisible()
	chkSettle()
	// Full screen: the form covers the whole phone window.
	var full bool
	p.Evaluate(`(() => { const d = [...document.querySelectorAll('[role=dialog]')].find(e => e.textContent.includes('Pelanggan baru') && e.getBoundingClientRect().width > 0); if (!d) return false; const r = d.getBoundingClientRect(); return r.left <= 1 && r.top <= 1 && r.width >= window.innerWidth - 1 && r.height >= window.innerHeight - 1; })()`, &full)
	if !full {
		t.Errorf("the new customer form is not full screen on a phone")
	}
	san_e2e.Expect(dlg.CSS(`input[name="name"]`)).ToHaveValue(name)
	dlg.CSS(`input[name="phone"]`).Fill("0821" + m[len(m)-6:])
	NoSideScroll(t, p)
	stinShot(p, "cu-pos34-form-390")
	dlg.Role("button", "Simpan").Click()
	san_e2e.Expect(dlg).ToBeHidden()
	san_e2e.Expect(p.TestID("pos-customer")).ToContainText(name)
	found := cuCustomers(t, s, name)
	if len(found) != 1 || cuDraft(t, s).GetCustomerId() != found[0].GetId() {
		t.Fatalf("customers %v: want the new customer on the phone's cart", found)
	}
	stinShot(p, "cu-pos34-picked-390")
}

// acceptance: CREDIT-23
func TestV2Sell_TempoNoDownPaymentToNewCustomer(t *testing.T) {
	t.Parallel()
	s, gula, m := cuShop(t)
	ctx := context.Background()
	cashier := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir Budi "+m)
	p := s.Page(t, s.Login(t, cashier.Email, cashier.Password), s.MainWarehouse)
	p.Goto("/pos")
	cuAdd(p, gula)
	p.TestID("step-" + gula.GetSku() + "-more").Click()
	san_e2e.Expect(p.TestID("total-total")).ToContainText("/" + rp(36000) + "/")

	// The customer is made right at the till.
	name := "Warung Bu Tini " + m
	cuCreateFromPicker(t, p, name, "0813"+m[len(m)-6:], "")
	san_e2e.Expect(p.TestID("pos-customer")).ToContainText(name)

	// Tempo, the default due date, no uang muka: nothing to pay now.
	p.TestID("pay-credit").Click()
	credit := p.TestID("pos-credit")
	san_e2e.Expect(credit).ToBeVisible()
	san_e2e.Expect(p.TestID("pos-owed")).ToContainText("/" + rp(36000) + "/")
	san_e2e.Expect(p.TestID("pos-paid")).ToHaveCount(0)
	san_e2e.Expect(p.TestID("pos-change")).ToHaveCount(0)
	san_e2e.Expect(p.TestID("pos-problem")).ToHaveCount(0)
	chkSettle()
	stinShot(p, "cu-credit23-tempo-no-dp-1280")
	p.TestID("pos-finish").Click()
	done := p.TestID("pos-done")
	san_e2e.Expect(done).ToBeVisible()
	san_e2e.Expect(done).ToContainText("/Sisa tagihan[^R]*Rp\\s*" + rp(36000) + "/")
	san_e2e.Expect(done.TestID("pos-done-change")).ToHaveCount(0)
	chkSettle()
	stinShot(p, "cu-credit23-done-1280")

	sales := rpc(s.As.Sales.ListSales(ctx, connect.NewRequest(&posv1.ListSalesRequest{
		Status: posv1.SaleStatus_SALE_STATUS_COMPLETED, Limit: 10,
	}))).Must(t, "ListSales").GetSales()
	if len(sales) != 1 {
		t.Fatalf("want 1 completed sale, got %d", len(sales))
	}
	sale := sales[0]
	cust := cuCustomers(t, s, name)
	if !sale.GetIsCredit() || sale.GetDownPayment() != 0 || sale.GetPaidAmount() != 0 || sale.GetOutstanding() != 36000 ||
		sale.GetPaymentSource() != posv1.PaymentSource_PAYMENT_SOURCE_UNSPECIFIED || len(cust) != 1 || sale.GetCustomerId() != cust[0].GetId() {
		t.Fatalf("tempo sale credit=%v down=%d paid=%d owed=%d source=%v customer=%q", sale.GetIsCredit(), sale.GetDownPayment(),
			sale.GetPaidAmount(), sale.GetOutstanding(), sale.GetPaymentSource(), sale.GetCustomerId())
	}

	// Kas & bank: the shop's default cash account got nothing at the sale.
	ws := rpc(s.As.Finance.ListWarehouseAccounts(ctx, connect.NewRequest(&financev1.ListWarehouseAccountsRequest{Limit: 50}))).
		Must(t, "ListWarehouseAccounts").GetWarehouses()
	kasID := ""
	for _, w := range ws {
		if w.GetWarehouseId() == s.MainWarehouse {
			kasID = w.GetCashAccountId()
		}
	}
	if kasID == "" {
		t.Fatal("MAIN has no cash account")
	}
	time.Sleep(time.Second) // give the event relay time to (not) post
	if b := finBalance(t, s, kasID); b != 0 {
		t.Fatalf("Kas balance %d right after a Tempo sale with no uang muka, want 0", b)
	}

	// The order: Belum lunas, the whole amount owed.
	p.Goto("/orders/" + sale.GetId())
	totals := p.TestID("sale-totals")
	san_e2e.Expect(p.Text("Belum lunas").First()).ToBeVisible()
	san_e2e.Expect(totals).ToContainText("/Sisa tagihan\\s*Rp\\s*" + rp(36000) + "/")
	chkSettle()
	stinShot(p, "cu-credit23-order-unpaid-1280")

	// Paid later in full: Lunas, and the money lands in Kas & bank.
	p.Role("button", "Terima pembayaran").First().Click()
	dlg := p.Role("dialog", "Terima pembayaran")
	san_e2e.Expect(dlg).ToBeVisible()
	dlg.Role("button", "Terima pembayaran").Click()
	san_e2e.Expect(p.Text("/Rp\\s*" + rp(36000) + " diterima untuk " + sale.GetSaleNo() + "/")).ToBeVisible()
	san_e2e.Expect(dlg).ToBeHidden()
	// Paid off: the Belum lunas badge is gone and nothing is owed.
	san_e2e.Expect(totals).ToContainText("/Sisa tagihan\\s*Rp\\s*0/")
	san_e2e.Expect(p.Text("Belum lunas")).ToBeHidden()
	got := sellGetSale(t, s, sale.GetId())
	if got.GetPaymentStatus() != posv1.SalePaymentStatus_SALE_PAYMENT_STATUS_PAID || got.GetOutstanding() != 0 {
		t.Fatalf("after paying in full: status=%v outstanding=%d", got.GetPaymentStatus(), got.GetOutstanding())
	}
	for i := 0; i < 100 && finBalance(t, s, kasID) != 36000; i++ {
		time.Sleep(100 * time.Millisecond)
	}
	if b := finBalance(t, s, kasID); b != 36000 {
		t.Fatalf("Kas balance %d after receiving the payment, want 36000", b)
	}
	stinShot(p, "cu-credit23-order-paid-1280")
}
