package browser

import (
	"context"
	"regexp"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	customerv1 "github.com/justmart/backend/gen/customer_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	posv1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// Card TP1: Tempo with no uang muka always goes through. At San's till the
// new Kasir said "Uang muka harus kurang dari total." with the uang muka
// left at 0: the check ran against a total of Rp 0, which is what an empty
// cart has (Tempo picked before the first scan, or every line removed). The
// message now shows only for a real down payment of the total or more, and a
// sale of Rp 0 says it cannot be Tempo. Helpers carry the prefix tp.

// tpWrongText is the old message (and the start of nothing new): it must
// never show with no down payment.
const tpWrongText = "/kurang dari total/"

// tpShop is a shop of business type kind (retail / pharmacy) with sugar in
// stock (18.000 a kg), a customer and a cashier signed in at /pos.
type tpShop struct {
	s    *Shop
	gula *inventoryv1.Product
	cust *customerv1.Customer
	m    string
}

func newTpShop(t *testing.T, opts ...ShopOption) *tpShop {
	t.Helper()
	s := NewShop(t, opts...)
	m := marker()
	gula := s.Product(t, "GL"+m, "Gula Pasir "+m, "kg", 18000)
	s.Stock(t, gula, "LG"+m, 50, 14000)
	return &tpShop{s: s, gula: gula, cust: sellCustomer(t, s, "Warung Bu Tini "+m, "0813"+m[len(m)-6:]), m: m}
}

func (x *tpShop) cashierPage(t *testing.T, opts ...PageOption) *san_e2e.Page {
	t.Helper()
	cashier := x.s.User(t, authv1.Role_ROLE_CASHIER, "Kasir Tempo "+x.m)
	p := x.s.Page(t, x.s.Login(t, cashier.Email, cashier.Password), x.s.MainWarehouse, opts...)
	p.Goto("/pos")
	san_e2e.Expect(p.TestID("pos-search")).ToBeVisible()
	return p
}

// tpPickCustomer attaches the shop's customer to the cart.
func (x *tpShop) pickCustomer(p *san_e2e.Page) {
	p.TestID("pos-pick-customer").Click()
	cd := p.TestID("pos-customer-dialog")
	san_e2e.Expect(cd).ToBeVisible()
	cd.Role("searchbox", "Cari nama atau no. HP").Fill(x.cust.GetName())
	cd.TestID("pick-" + x.cust.GetId()).Click()
	san_e2e.Expect(cd).ToBeHidden()
	san_e2e.Expect(p.TestID("pos-customer")).ToContainText(x.cust.GetName())
}

// tpNoDownMessage: nothing in the Tempo form faults the down payment.
func tpNoDownMessage(t *testing.T, p *san_e2e.Page, when string) {
	t.Helper()
	chkSettle()
	if n := p.Text(tpWrongText).Count(); n > 0 {
		t.Fatalf("%s: %q shows %d time(s) with no down payment", when, "kurang dari total", n)
	}
	if n := p.TestID("pos-down-error").Count(); n > 0 {
		t.Fatalf("%s: a down payment error shows with no down payment: %q", when, p.TestID("pos-down-error").First().InnerText())
	}
}

// tpOnlyCompleted is the one completed sale; it must be Tempo with nothing
// paid and the whole total owed.
func (x *tpShop) onlyCompleted(t *testing.T, total int64) *posv1.Sale {
	t.Helper()
	sales := rpc(x.s.As.Sales.ListSales(context.Background(), connect.NewRequest(&posv1.ListSalesRequest{
		Status: posv1.SaleStatus_SALE_STATUS_COMPLETED, Limit: 10,
	}))).Must(t, "ListSales").GetSales()
	if len(sales) != 1 {
		t.Fatalf("want 1 completed sale, got %d", len(sales))
	}
	sale := sales[0]
	if !sale.GetIsCredit() || sale.GetDownPayment() != 0 || sale.GetPaidAmount() != 0 || sale.GetOutstanding() != total ||
		sale.GetCustomerId() != x.cust.GetId() {
		t.Fatalf("tempo sale credit=%v down=%d paid=%d owed=%d customer=%q, want credit, 0, 0, %d, %s", sale.GetIsCredit(),
			sale.GetDownPayment(), sale.GetPaidAmount(), sale.GetOutstanding(), sale.GetCustomerId(), total, x.cust.GetId())
	}
	return sale
}

// acceptance: CREDIT-27
func TestV2Tempo_NoDownPaymentCompletesInTheNewKasir(t *testing.T) {
	t.Parallel()
	for _, kind := range []string{"retail", "pharmacy"} {
		t.Run(kind, func(t *testing.T) {
			x := newTpShop(t, V2(), Business(kind))
			p := x.cashierPage(t)

			// The case San hit: Tempo picked on the empty cart, before the
			// first scan. No down payment message.
			p.TestID("pay-credit").Click()
			san_e2e.Expect(p.TestID("pos-credit")).ToBeVisible()
			tpNoDownMessage(t, p, "Tempo on the empty cart")

			cuAdd(p, x.gula)
			p.TestID("step-" + x.gula.GetSku() + "-more").Click()
			san_e2e.Expect(p.TestID("total-total")).ToContainText("/" + rp(36000) + "/")
			x.pickCustomer(p)
			tpNoDownMessage(t, p, "Tempo with the uang muka left empty")

			// Typed 0, typed then cleared: still nothing to pay now.
			down := p.TestID("pos-down")
			down.Fill("0")
			tpNoDownMessage(t, p, "uang muka 0")
			down.Fill("5000")
			down.Fill("")
			tpNoDownMessage(t, p, "uang muka typed then cleared")
			san_e2e.Expect(p.TestID("pos-owed")).ToContainText("/" + rp(36000) + "/")
			san_e2e.Expect(p.TestID("pos-paid")).ToHaveCount(0)
			san_e2e.Expect(p.TestID("pos-problem")).ToHaveCount(0)
			chkSettle()
			stinShot(p, "tp-credit27-"+kind+"-ready-1280")

			p.TestID("pos-finish").Click()
			done := p.TestID("pos-done")
			san_e2e.Expect(done).ToBeVisible()
			san_e2e.Expect(done).ToContainText("/Sisa tagihan[^R]*Rp\\s*" + rp(36000) + "/")
			x.onlyCompleted(t, 36000)
		})
	}

	// On a phone (390): the same, from the cart sheet.
	t.Run("phone", func(t *testing.T) {
		x := newTpShop(t, V2())
		p := x.cashierPage(t, Phone())
		ps := p.TestID("pos-search")
		ps.Fill(x.gula.GetSku())
		ps.Press("Enter")
		san_e2e.Expect(p.TestID("pos-cart-bar")).ToContainText("/" + rp(18000) + "/")
		p.TestID("pos-cart-bar").Click()
		sheet := p.TestID("pos-cart-sheet")
		san_e2e.Expect(sheet).ToBeVisible()
		x.pickCustomer(p)
		sheet.TestID("pay-credit").Click()
		san_e2e.Expect(sheet.TestID("pos-credit")).ToBeVisible()
		sheet.TestID("pos-down").Fill("0")
		tpNoDownMessage(t, p, "phone, uang muka 0")
		san_e2e.Expect(sheet.TestID("pos-owed")).ToContainText("/" + rp(18000) + "/")
		NoSideScroll(t, p)
		chkSettle()
		stinShot(p, "tp-credit27-ready-390")
		sheet.TestID("pos-finish").Click()
		san_e2e.Expect(p.TestID("pos-done")).ToBeVisible()
		x.onlyCompleted(t, 18000)
	})
}

// acceptance: CREDIT-28
func TestLama_TempoNoDownPaymentCompletes(t *testing.T) {
	t.Parallel()
	x := newTpShop(t, Shipped(nil))
	p := x.s.OwnerPage(t, Storage(map[string]string{"justmart_lang": "en"}))
	openLamaPos(p, x.gula.GetSku(), x.gula.GetName())
	san_e2e.Expect(p.Text("/^1 items?$/")).ToBeVisible()

	// The customer goes on the open cart over the API; a reload brings the
	// cart back with it (the cart id is kept in justmart_pos_draft).
	drafts := rpc(x.s.As.Sales.ListSales(context.Background(), connect.NewRequest(&posv1.ListSalesRequest{
		Status: posv1.SaleStatus_SALE_STATUS_DRAFT, Limit: 10,
	}))).Must(t, "ListSales").GetSales()
	if len(drafts) != 1 {
		t.Fatalf("want 1 draft, got %d", len(drafts))
	}
	rpc(x.s.As.Sales.SetSaleCustomer(context.Background(), connect.NewRequest(&posv1.SetSaleCustomerRequest{
		SaleId: drafts[0].GetId(), CustomerId: x.cust.GetId(),
	}))).Must(t, "SetSaleCustomer")
	p.Goto("/lama/pos")
	san_e2e.Expect(p.Text(x.cust.GetName()).First()).ToBeVisible()

	// Tempo on, the uang muka left at its 0: Selesaikan (F8) completes it.
	p.Text("Credit (Tempo)").Click()
	down := p.Role("textbox", "Down payment")
	san_e2e.Expect(down).ToBeVisible()
	tpNoDownMessage(t, p, "/lama Tempo, uang muka 0")
	chkSettle()
	stinShot(p, "tp-credit28-lama-ready-1280")
	p.Press("F8")
	receipt := p.Role("dialog", "")
	san_e2e.Expect(receipt).ToBeVisible()
	if path := pathname(p); path != "/lama/pos" {
		t.Fatalf("the sale left /lama: at %s", path)
	}
	x.onlyCompleted(t, 18000)
}

// acceptance: CREDIT-29
func TestV2Tempo_SwitchingKeepsUangMukaAtZero(t *testing.T) {
	t.Parallel()
	x := newTpShop(t, V2())
	p := x.cashierPage(t)
	cuAdd(p, x.gula)
	san_e2e.Expect(p.TestID("total-total")).ToContainText("/" + rp(18000) + "/")
	x.pickCustomer(p)

	// 50.000 typed under Tunai, then Tempo: Bayar does not leak into Uang muka.
	p.TestID("pos-paid").Fill("50000")
	p.TestID("pay-credit").Click()
	san_e2e.Expect(p.TestID("pos-down")).ToHaveValue("")
	san_e2e.Expect(p.TestID("pos-owed")).ToContainText("/" + rp(18000) + "/")
	tpNoDownMessage(t, p, "Tunai 50.000 then Tempo")
	// Tempo -> Tunai -> Tempo: still nothing down.
	p.TestID("pay-cash").Click()
	p.TestID("pay-credit").Click()
	san_e2e.Expect(p.TestID("pos-down")).ToHaveValue("")
	tpNoDownMessage(t, p, "Tempo -> Tunai -> Tempo")
	san_e2e.Expect(p.TestID("pos-problem")).ToHaveCount(0)

	p.TestID("pos-finish").Click()
	san_e2e.Expect(p.TestID("pos-done")).ToBeVisible()
	x.onlyCompleted(t, 18000)
}

// acceptance: CREDIT-30
func TestV2Tempo_MessageOnlyForDownPaymentOfTheTotal(t *testing.T) {
	t.Parallel()
	x := newTpShop(t, V2())
	free := x.s.Product(t, "FR"+x.m, "Kantong Gratis "+x.m, "pcs", 0)
	x.s.Stock(t, free, "LF"+x.m, 50, 0)
	p := x.cashierPage(t)
	cuAdd(p, x.gula)
	p.TestID("step-" + x.gula.GetSku() + "-more").Click()
	san_e2e.Expect(p.TestID("total-total")).ToContainText("/" + rp(36000) + "/")
	x.pickCustomer(p)
	p.TestID("pay-credit").Click()

	// Below the total: fine.
	down := p.TestID("pos-down")
	down.Fill("20000")
	tpNoDownMessage(t, p, "uang muka 20.000 of 36.000")
	// The total itself: the clear message and Bayar lunas.
	down.Fill("36000")
	msg := p.TestID("pos-down-error")
	san_e2e.Expect(msg).ToContainText("Uang muka sama dengan atau lebih dari total, jadi tidak ada yang diutang. Kurangi uang muka, atau bayar lunas dengan Tunai/non-tunai.")
	san_e2e.Expect(p.TestID("pos-finish")).ToBeDisabled()
	chkSettle()
	stinShot(p, "tp-credit30-too-high-1280")
	// The total dropping under a typed down payment (a line taken off)
	// makes a once-valid down payment the total or more.
	down.Fill("20000")
	tpNoDownMessage(t, p, "uang muka 20.000 again")
	less := p.TestID("step-" + x.gula.GetSku() + "-less")
	less.ScrollIntoView()
	less.Click()
	san_e2e.Expect(p.TestID("total-total")).ToContainText("/" + rp(18000) + "/")
	san_e2e.Expect(msg).ToBeVisible()
	// No cash box for a down payment that cannot stand.
	san_e2e.Expect(p.TestID("pos-paid")).ToHaveCount(0)
	// Bayar lunas: back to paying the sale in full, in cash.
	p.TestID("pos-pay-full").Click()
	san_e2e.Expect(p.TestID("pay-cash")).ToHaveAttr("aria-pressed", "true")
	san_e2e.Expect(p.TestID("pos-credit")).ToHaveCount(0)
	p.TestID("pos-paid").Fill("20000")
	san_e2e.Expect(p.TestID("pos-change")).ToContainText("/" + rp(2000) + "/")
	p.TestID("pos-finish").Click()
	san_e2e.Expect(p.TestID("pos-done")).ToBeVisible()
	sales := rpc(x.s.As.Sales.ListSales(context.Background(), connect.NewRequest(&posv1.ListSalesRequest{
		Status: posv1.SaleStatus_SALE_STATUS_COMPLETED, Limit: 10,
	}))).Must(t, "ListSales").GetSales()
	if len(sales) != 1 || sales[0].GetIsCredit() || sales[0].GetPaidAmount() != 20000 || sales[0].GetTotal() != 18000 {
		t.Fatalf("Bayar lunas: want one cash sale of 18.000 paid with 20.000, got %v", sales)
	}

	// A cart of Rp 0 (a free bag): Tempo says it cannot be owed, never
	// "uang muka harus kurang dari total".
	p.TestID("pos-next").Click()
	san_e2e.Expect(p.TestID("pos-search")).ToBeVisible()
	search := p.TestID("pos-search")
	search.Fill(free.GetSku())
	san_e2e.Expect(p.TestID("result-" + free.GetSku() + "-pcs")).ToBeVisible()
	search.Press("Enter")
	san_e2e.Expect(p.TestID("line-" + free.GetSku())).ToBeVisible()
	x.pickCustomer(p)
	p.TestID("pay-credit").Click()
	san_e2e.Expect(p.TestID("pos-credit-zero")).ToContainText("Total Rp 0: tidak ada yang bisa diutang, jadi tidak bisa tempo.")
	tpNoDownMessage(t, p, "Tempo on a cart of Rp 0")
	san_e2e.Expect(p.TestID("pos-problem")).ToContainText("Total Rp 0 tidak bisa tempo")
	chkSettle()
	stinShot(p, "tp-credit30-total-zero-1280")

	// Phone width (another till, its own cart): the message case fits.
	ph := x.cashierPage(t, Phone())
	ps := ph.TestID("pos-search")
	ps.Fill(free.GetSku())
	ps.Press("Enter")
	san_e2e.Expect(ph.TestID("pos-cart-bar")).ToBeVisible()
	ph.TestID("pos-cart-bar").Click()
	sheet := ph.TestID("pos-cart-sheet")
	san_e2e.Expect(sheet.TestID("line-" + free.GetSku())).ToBeVisible()
	sheet.TestID("pay-credit").Click()
	san_e2e.Expect(sheet.TestID("pos-credit-zero")).ToBeVisible()
	NoSideScroll(t, ph)
	chkSettle()
	stinShot(ph, "tp-credit30-total-zero-390")
}

// acceptance: CREDIT-31
func TestV2Tempo_ReceiptSaysUangMukaRpZero(t *testing.T) {
	t.Parallel()
	addr, jobs := logoPrinter(t)
	x := newTpShop(t, V2(), NetworkPrinter(addr))
	p := x.cashierPage(t)
	cuAdd(p, x.gula)
	x.pickCustomer(p)
	p.TestID("pay-credit").Click()
	tpNoDownMessage(t, p, "receipt test, Tempo")
	p.TestID("pos-finish").Click()
	done := p.TestID("pos-done")
	san_e2e.Expect(done).ToBeVisible()
	sale := x.onlyCompleted(t, 18000)

	done.TestID("pos-print").Click()
	out := string(lblJob(t, jobs))
	due := sale.GetDueDate() // YYYY-MM-DD; the receipt prints DD-MM-YYYY
	dueOnPaper := due[8:10] + "-" + due[5:7] + "-" + due[0:4]
	for _, re := range []string{`Uang muka\s+Rp 0\b`, `Sisa\s+Rp 18\.000`, `Jatuh tempo\s+` + dueOnPaper} {
		if !regexp.MustCompile(re).MatchString(out) {
			t.Fatalf("receipt does not match %q:\n%q", re, out)
		}
	}
	if regexp.MustCompile(`Bayar \(|Kembali`).MatchString(out) {
		t.Fatalf("a Tempo receipt with no down payment shows a payment or change:\n%q", out)
	}
}
