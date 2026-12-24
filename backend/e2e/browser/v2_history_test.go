package browser

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	financev1 "github.com/justmart/backend/gen/finance_iface/v1"
	posv1 "github.com/justmart/backend/gen/pos_iface/v1"
	purchasingv1 "github.com/justmart/backend/gen/purchasing_iface/v1"
)

// Riwayat (card HS1): a restock order's and an order's history with the
// right person on each step, the empty note on a document from before the
// update, ?tab=riwayat, the phone chips; and "Oleh" in Kas & bank Mutasi.

// histAs signs a new user in and returns their API.
func histAs(t *testing.T, s *Shop, role authv1.Role, name string) *Clients {
	t.Helper()
	u := s.User(t, role, name)
	return s.Clients(s.Login(t, u.Email, u.Password))
}

// histCash is the shop's default cash account (Kas Gudang Utama).
func histCash(t *testing.T, s *Shop) *financev1.FinancialAccount {
	t.Helper()
	r := rpc(s.As.Finance.ListAccounts(context.Background(), connect.NewRequest(&financev1.ListAccountsRequest{}))).Must(t, "ListAccounts")
	for _, a := range r.GetAccounts() {
		if a.GetType() == financev1.AccountType_ACCOUNT_TYPE_CASH {
			return a
		}
	}
	t.Fatal("the shop has no cash account")
	return nil
}

// histRows waits for n Riwayat rows (desktop table) and returns them.
func histRows(p *san_e2e.Page, n int) san_e2e.Locator {
	rows := p.TestID("history-table").TestID("history-row")
	san_e2e.Expect(rows).ToHaveCount(n)
	return rows
}

// histWideShot saves the page at 1920 wide once its n Riwayat rows are in.
func histWideShot(t *testing.T, s *Shop, url string, n int, name string) {
	t.Helper()
	w := s.OwnerPage(t, func(o *san_e2e.PageOptions) { o.Viewport = san_e2e.Viewport{Width: 1920, Height: 1080} })
	w.Goto(url)
	histRows(w, n)
	stinShot(w, name)
}

// acceptance: HIST-24, HIST-27
func TestV2History_RestokStepsWithTheRightPeople(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("pharmacy"))
	m := marker()
	ctx := context.Background()
	admin := histAs(t, s, authv1.Role_ROLE_PHARMACIST, "Rina Admin")
	sup := s.Supplier(t, "HS"+m, "PBF Riwayat "+m)
	para := s.Product(t, "HP-"+m, "Paracetamol "+m, "strip", 5000)
	kas := histCash(t, s)

	// The owner makes it, the Admin edits the draft, the owner sends it, the
	// Admin pays from the cash account, the owner receives the goods.
	o := rpc(s.As.POs.CreatePurchaseOrder(ctx, connect.NewRequest(&purchasingv1.CreatePurchaseOrderRequest{
		SupplierId: sup.GetId(),
		Items:      []*purchasingv1.PurchaseOrderItemInput{{ProductId: para.GetId(), OrderedQty: 3, PackCostPrice: 4000}},
	}))).Must(t, "CreatePurchaseOrder").GetOrder()
	rpc(admin.POs.UpdatePurchaseOrder(ctx, connect.NewRequest(&purchasingv1.UpdatePurchaseOrderRequest{
		Id: o.GetId(), InvoiceNo: "FKT-" + m,
		Items: []*purchasingv1.PurchaseOrderItemInput{{ProductId: para.GetId(), OrderedQty: 5, PackCostPrice: 4000}},
	}))).Must(t, "UpdatePurchaseOrder")
	o = rpc(s.As.POs.SendPurchaseOrder(ctx, connect.NewRequest(&purchasingv1.SendPurchaseOrderRequest{Id: o.GetId()}))).Must(t, "SendPurchaseOrder").GetOrder()
	rpc(admin.Payments.PayPurchase(ctx, connect.NewRequest(&purchasingv1.PayPurchaseRequest{
		PurchaseOrderId: o.GetId(), Amount: 20000, AccountId: kas.GetId(),
	}))).Must(t, "PayPurchase")
	rpc(s.As.Receipts.CreateReceipt(ctx, connect.NewRequest(&purchasingv1.CreateReceiptRequest{
		PurchaseOrderId: o.GetId(), InvoiceNo: "FKT-" + m,
		Lines: []*purchasingv1.ReceiveLineInput{{PurchaseOrderItemId: o.GetItems()[0].GetId(), Qty: 5, BatchNumber: "HB-" + m, ExpiryDate: "2099-12-31"}},
	}))).Must(t, "CreateReceipt")

	// A link with ?tab=riwayat opens it; the status track stays above.
	p := s.OwnerPage(t)
	p.Goto("/purchasing/" + o.GetId() + "?tab=riwayat")
	san_e2e.Expect(p.TestID("po-track")).ToBeVisible()
	rows := histRows(p, 6) // dibuat, diubah, dikirim, dibayar, diterima, Selesai
	want := []struct{ title, who string }{
		{"Selesai", "Sistem"},
		{"Barang diterima", "Pemilik"},
		{"Dibayar", "Rina Admin"},
		{"Dikirim ke pemasok", "Pemilik"},
		{"Draf diubah", "Rina Admin"},
		{"PO dibuat (draf)", "Pemilik"},
	}
	for i, w := range want {
		r := rows.Nth(i)
		san_e2e.Expect(r.TestID("history-title")).ToContainText(w.title)
		san_e2e.Expect(r.TestID("history-who")).ToContainText(w.who)
	}
	san_e2e.Expect(rows.Nth(4).TestID("history-diff")).ToContainText("/3 → 5/")
	san_e2e.Expect(rows.Nth(2)).ToContainText(kas.GetName())
	san_e2e.Expect(p.TestID("tab-riwayat")).ToContainText("6")
	stinShot(p, "hist-restok-riwayat-1280")
	histWideShot(t, s, "/purchasing/"+o.GetId()+"?tab=riwayat", 6, "hist-restok-riwayat-1920")

	// Rincian is the page as it was.
	p.TestID("tab-rincian").Click()
	p.ExpectURL(`/purchasing/` + o.GetId() + `$`)
	san_e2e.Expect(p.TestID("po-lines")).ToBeVisible()
}

// acceptance: HIST-25, HIST-26
func TestV2History_PesananStepsWithTheRightPeople(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	ctx := context.Background()
	kasir := histAs(t, s, authv1.Role_ROLE_CASHIER, "Dewi Kasir")
	beras := s.Product(t, "HB"+m, "Beras "+m, "karung", 70000)
	s.Stock(t, beras, "LB"+m, 20, 60000)
	cust := sellCustomer(t, s, "Toko Riwayat "+m, "0816"+m[len(m)-6:])
	kas := histCash(t, s)

	// The Kasir sells on Tempo with a down payment, the owner receives the
	// rest, then refunds it.
	sale := rpc(kasir.Sales.StartSale(ctx, connect.NewRequest(&posv1.StartSaleRequest{}))).Must(t, "StartSale").GetSale()
	rpc(kasir.Sales.AddItem(ctx, connect.NewRequest(&posv1.AddItemRequest{SaleId: sale.GetId(), ProductId: beras.GetId(), Qty: 2}))).Must(t, "AddItem")
	rpc(kasir.Sales.SetSaleCustomer(ctx, connect.NewRequest(&posv1.SetSaleCustomerRequest{SaleId: sale.GetId(), CustomerId: cust.GetId()}))).Must(t, "SetSaleCustomer")
	rpc(kasir.Sales.CompleteSale(ctx, connect.NewRequest(&posv1.CompleteSaleRequest{
		SaleId: sale.GetId(), IsCredit: true, DueDate: sellDay(14), DownPayment: 40000, PaidAmount: 40000, PaymentSource: posv1.PaymentSource_PAYMENT_SOURCE_CASH,
	}))).Must(t, "CompleteSale (Tempo)")
	rpc(s.As.Sales.ReceiveSalePayment(ctx, connect.NewRequest(&posv1.ReceiveSalePaymentRequest{
		SaleId: sale.GetId(), Amount: 100000, PaymentSource: posv1.PaymentSource_PAYMENT_SOURCE_CASH, AccountId: kas.GetId(),
	}))).Must(t, "ReceiveSalePayment")
	rpc(s.As.Sales.RefundSale(ctx, connect.NewRequest(&posv1.RefundSaleRequest{SaleId: sale.GetId(), Reason: "beras basah", Restock: true}))).Must(t, "RefundSale")

	p := s.OwnerPage(t)
	p.Goto("/orders/" + sale.GetId())
	p.TestID("tab-riwayat").Click()
	p.ExpectURL(`\?tab=riwayat$`)
	rows := histRows(p, 3)
	san_e2e.Expect(rows.Nth(0).TestID("history-title")).ToContainText("Refund")
	san_e2e.Expect(rows.Nth(0)).ToContainText("beras basah")
	san_e2e.Expect(rows.Nth(0).TestID("history-who")).ToContainText("Pemilik")
	san_e2e.Expect(rows.Nth(1).TestID("history-title")).ToContainText("Pembayaran Tempo diterima")
	san_e2e.Expect(rows.Nth(1).TestID("history-who")).ToContainText("Pemilik")
	san_e2e.Expect(rows.Nth(2).TestID("history-title")).ToContainText("Pesanan dibuat · Tempo")
	san_e2e.Expect(rows.Nth(2)).ToContainText("DP")
	san_e2e.Expect(rows.Nth(2).TestID("history-who")).ToContainText("Dewi Kasir · Kasir")
	stinShot(p, "hist-pesanan-riwayat-1280")
	histWideShot(t, s, "/orders/"+sale.GetId()+"?tab=riwayat", 3, "hist-pesanan-riwayat-1920")

	// Phone: Rincian / Riwayat are chips; a row reads title, detail and
	// "name · role · time".
	ph := s.OwnerPage(t, Phone())
	ph.Goto("/orders/" + sale.GetId())
	ph.TestID("chip-riwayat").Click()
	items := ph.TestID("history-list").TestID("history-item")
	san_e2e.Expect(items).ToHaveCount(3)
	san_e2e.Expect(items.Nth(2)).ToContainText("Dewi Kasir · Kasir · ")
	NoSideScroll(t, ph)
	stinShot(ph, "hist-pesanan-riwayat-390")
	ph.TestID("chip-rincian").Click()
	san_e2e.Expect(ph.TestID("sale-totals")).ToBeVisible()
}

// acceptance: HIST-26
func TestV2History_RestokChipsOnPhone(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	ctx := context.Background()
	sup := s.Supplier(t, "HQ"+m, "PBF Ponsel "+m)
	prod := s.Product(t, "HQ-"+m, "Sabun "+m, "pcs", 5000)
	o := rpc(s.As.POs.CreatePurchaseOrder(ctx, connect.NewRequest(&purchasingv1.CreatePurchaseOrderRequest{
		SupplierId: sup.GetId(), Items: []*purchasingv1.PurchaseOrderItemInput{{ProductId: prod.GetId(), OrderedQty: 2, PackCostPrice: 3000}},
	}))).Must(t, "CreatePurchaseOrder").GetOrder()
	rpc(s.As.POs.SendPurchaseOrder(ctx, connect.NewRequest(&purchasingv1.SendPurchaseOrderRequest{Id: o.GetId()}))).Must(t, "SendPurchaseOrder")
	ph := s.OwnerPage(t, Phone())
	ph.Goto("/purchasing/" + o.GetId())
	ph.TestID("chip-riwayat").Click()
	items := ph.TestID("history-list").TestID("history-item")
	san_e2e.Expect(items).ToHaveCount(2)
	san_e2e.Expect(items.Nth(0)).ToContainText("Dikirim ke pemasok")
	NoSideScroll(t, ph)
	stinShot(ph, "hist-restok-riwayat-390")
	ph.TestID("chip-rincian").Click()
	san_e2e.Expect(ph.TestID("po-lines")).ToBeVisible()
}

// acceptance: HIST-23
func TestV2History_BeforeTheUpdateShowsTheNote(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	ctx := context.Background()
	sup := s.Supplier(t, "HO"+m, "PBF Lama "+m)
	prod := s.Product(t, "HO-"+m, "Kopi "+m, "pcs", 5000)
	s.Stock(t, prod, "HO"+m, 10, 3000)
	o := rpc(s.As.POs.CreatePurchaseOrder(ctx, connect.NewRequest(&purchasingv1.CreatePurchaseOrderRequest{
		SupplierId: sup.GetId(), Items: []*purchasingv1.PurchaseOrderItemInput{{ProductId: prod.GetId(), OrderedQty: 2, PackCostPrice: 3000}},
	}))).Must(t, "CreatePurchaseOrder").GetOrder()
	sale := sellCashSale(t, s, 1, prod)
	// Made before v2.1.0: no history rows.
	dateExec(t, s, "DELETE FROM document_events WHERE doc_id IN (?, ?)", o.GetId(), sale.GetId())

	p := s.OwnerPage(t)
	for _, url := range []string{"/purchasing/" + o.GetId(), "/orders/" + sale.GetId()} {
		p.Goto(url + "?tab=riwayat")
		san_e2e.Expect(p.TestID("history-empty")).ToHaveText("Belum ada kegiatan. Riwayat dicatat sejak update v2.1.0.")
	}
	stinShot(p, "hist-empty-1280")
}

// acceptance: FIN-55
func TestV2History_MutasiOlehColumnAndFilter(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	ctx := context.Background()
	kasir := histAs(t, s, authv1.Role_ROLE_CASHIER, "Dewi Kasir")
	teh := s.Product(t, "HT"+m, "Teh "+m, "pcs", 5000)
	s.Stock(t, teh, "HT"+m, 50, 3000)
	kas := histCash(t, s)
	sell := func(c *Clients, qty int32) {
		sale := rpc(c.Sales.StartSale(ctx, connect.NewRequest(&posv1.StartSaleRequest{}))).Must(t, "StartSale").GetSale()
		sale = rpc(c.Sales.AddItem(ctx, connect.NewRequest(&posv1.AddItemRequest{SaleId: sale.GetId(), ProductId: teh.GetId(), Qty: qty}))).Must(t, "AddItem").GetSale()
		rpc(c.Sales.CompleteSale(ctx, connect.NewRequest(&posv1.CompleteSaleRequest{
			SaleId: sale.GetId(), PaymentSource: posv1.PaymentSource_PAYMENT_SOURCE_CASH, PaidAmount: sale.GetTotal(),
		}))).Must(t, "CompleteSale")
	}
	sell(kasir, 1)
	sell(kasir, 2)
	sell(s.As, 3)

	p := s.OwnerPage(t)
	p.Goto("/cash-bank/" + kas.GetId() + "?tab=statement")
	list := p.TestID("statement-list")
	san_e2e.Expect(list.TestID("txn-who").Filter("Dewi Kasir · Kasir")).ToHaveCount(2)
	// The owner's sale, and the account's opening row (the boot made it for the owner).
	san_e2e.Expect(list.TestID("txn-who").Filter("Pemilik")).ToHaveCount(2)
	// Oleh sits between Keterangan and Jumlah.
	san_e2e.Expect(list.CSS("th").Nth(1)).ToHaveText("/^keterangan$/i")
	san_e2e.Expect(list.CSS("th").Nth(2)).ToHaveText("/^oleh$/i")
	san_e2e.Expect(list.CSS("th").Nth(3)).ToHaveText("/^jumlah$/i")
	stinShot(p, "hist-mutasi-oleh-1280")

	// Filter: Oleh = Dewi Kasir leaves her two sales.
	p.TestID("filter").Click()
	p.Role("menuitemradio", "Dewi Kasir").Click()
	san_e2e.Expect(p.Text("Oleh: Dewi Kasir")).ToBeVisible()
	san_e2e.Expect(list.TestID("txn-who")).ToHaveCount(2)
	san_e2e.Expect(list.TestID("txn-who").Filter("Pemilik")).ToHaveCount(0)
	stinShot(p, "hist-mutasi-oleh-filter-1280")

	// Phone: "time · Name · Role" under each row.
	ph := s.OwnerPage(t, Phone())
	ph.Goto("/cash-bank/" + kas.GetId() + "?tab=statement")
	san_e2e.Expect(ph.TestID("txn-who-phone").Filter("Dewi Kasir · Kasir")).ToHaveCount(2)
	NoSideScroll(t, ph)
	stinShot(ph, "hist-mutasi-oleh-390")
}
