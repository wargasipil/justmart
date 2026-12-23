package browser

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	financev1 "github.com/justmart/backend/gen/finance_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	purchasingv1 "github.com/justmart/backend/gen/purchasing_iface/v1"
)

// The restock order as a document (frontend_v2 /purchasing/:id): what each
// delivery and return held, who paid from where, "Di luar akun" for the
// owner only; the supplier page's shortcuts; the PO form kept in the browser.

// docUnitID is the id of p's unit called name.
func docUnitID(t *testing.T, p *inventoryv1.Product, name string) string {
	t.Helper()
	for _, u := range p.GetUnits() {
		if u.GetName() == name {
			return u.GetId()
		}
	}
	t.Fatalf("product %s has no unit %q", p.GetSku(), name)
	return ""
}

// docSentPO seeds a sent order from sup: 2 box (x30) of a at 60 000 a box and
// 5 of b at 2 000.
func docSentPO(t *testing.T, s *Shop, sup *inventoryv1.Supplier, a, b *inventoryv1.Product) *purchasingv1.PurchaseOrder {
	t.Helper()
	ctx := context.Background()
	o := rpc(s.As.POs.CreatePurchaseOrder(ctx, connect.NewRequest(&purchasingv1.CreatePurchaseOrderRequest{
		SupplierId: sup.GetId(),
		InvoiceNo:  "FKT-" + sup.GetCode(),
		Items: []*purchasingv1.PurchaseOrderItemInput{
			{ProductId: a.GetId(), ProductUnitId: docUnitID(t, a, "box"), OrderedQty: 2, PackCostPrice: 60000},
			{ProductId: b.GetId(), OrderedQty: 5, PackCostPrice: 2000},
		},
	}))).Must(t, "CreatePurchaseOrder").GetOrder()
	rpc(s.As.POs.SendPurchaseOrder(ctx, connect.NewRequest(&purchasingv1.SendPurchaseOrderRequest{Id: o.GetId()}))).Must(t, "SendPurchaseOrder")
	return o
}

// docFocused is the aria-label of the element that has the focus.
func docFocused(p *san_e2e.Page) string {
	var label string
	p.Evaluate(`document.activeElement ? (document.activeElement.getAttribute("aria-label") || "") : ""`, &label)
	return label
}

// acceptance: RESTOCK-29
func TestV2RestockDoc_DeliveriesReturnsPayments(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	ctx := context.Background()
	sup := s.Supplier(t, "DS"+m, "Pemasok Dok "+m)
	a := s.Product(t, "DA-"+m, "Obat Dok A "+m, "tablet", 3000, Unit("box", 30, 80000))
	b := s.Product(t, "DB-"+m, "Obat Dok B "+m, "botol", 4000)
	bank := finAccount(t, s, financev1.AccountType_ACCOUNT_TYPE_BANK, "Bank Dok "+m, 1_000_000, 0)
	o := docSentPO(t, s, sup, a, b)
	nameA, nameB := a.GetName(), b.GetName()

	p := s.OwnerPage(t)
	p.Goto("/purchasing/" + o.GetId())
	// The line in boxes shows what one tablet works out to: 60 000 / 30.
	san_e2e.Expect(p.TestID("po-lines").TestID("po-line-base")).ToContainText(dashMoney(2000))

	// Terima barang: a note, and Enter moves to the same field of the next line.
	p.Role("button", "Terima barang").First().Click()
	dlg := p.TestID("receive-dialog")
	san_e2e.Expect(dlg).ToBeVisible()
	dlg.TestID("recv-invoice").Fill("INV-" + m)
	dlg.TestID("recv-note").Fill("Dus penyok " + m)
	qtyA := dlg.Role("textbox", "Datang "+nameA)
	qtyA.Fill("2")
	qtyA.Press("Enter")
	if got := docFocused(p); got != "Datang "+nameB {
		t.Fatalf("Enter in %s's quantity focused %q, want the next line's", nameA, got)
	}
	san_e2e.Expect(dlg).ToBeVisible() // Enter never saves the dialog
	dashReceiveLine(dlg, nameA, "2", "LA-"+m)
	dashReceiveLine(dlg, nameB, "5", "LB-"+m)
	stinShot(p, "restock29-receive-desktop")
	expA := dlg.Role("textbox", "/^(Tanggal )?[Kk]edaluwarsa.* "+nameA+"$/")
	expA.Press("Enter")
	if got := docFocused(p); got == "" || got == expA.Attr("aria-label") {
		t.Fatalf("Enter in %s's expiry left the focus on %q", nameA, got)
	}
	dlg.Role("button", "/^Terima /").Click()
	san_e2e.Expect(dlg).ToBeHidden()

	// Penerimaan: the invoice, the note, and each product with qty, batch, expiry.
	rec := p.TestID("card-receipts")
	san_e2e.Expect(rec).ToContainText("Faktur INV-" + m)
	san_e2e.Expect(rec).ToContainText("Catatan: Dus penyok " + m)
	lines := rec.CSS(`[data-testid^="receipt-lines-"]`)
	san_e2e.Expect(lines.TestID("doc-line").Filter(nameA)).ToContainText("/2 box/")
	san_e2e.Expect(lines.TestID("doc-line").Filter(nameA)).ToContainText("Batch LA-" + m)
	// Typed in as 31/12/2099: the no-expiry placeholder, never shown as a date.
	san_e2e.Expect(lines.TestID("doc-line").Filter(nameA)).ToContainText("Tidak kedaluwarsa")
	san_e2e.Expect(lines.TestID("doc-line").Filter(nameB)).ToContainText("/5 botol/")

	// A return of 1 box of A (over the API): Retur lists it with its lot.
	recs := rpc(s.As.Receipts.ListReceipts(ctx, connect.NewRequest(&purchasingv1.ListReceiptsRequest{PurchaseOrderId: o.GetId()}))).
		Must(t, "ListReceipts").GetReceipts()
	var lotA string
	for _, it := range recs[0].GetItems() {
		if it.GetProductId() == a.GetId() {
			lotA = it.GetId()
		}
	}
	rpc(s.As.Returns.CreatePurchaseReturn(ctx, connect.NewRequest(&purchasingv1.CreatePurchaseReturnRequest{
		PurchaseOrderId: o.GetId(), Reason: "Kemasan rusak",
		Lines: []*purchasingv1.ReturnLineInput{{PurchaseReceiptItemId: lotA, Qty: 1}},
	}))).Must(t, "CreatePurchaseReturn")
	p.Reload()
	ret := p.TestID("card-returns")
	san_e2e.Expect(ret).ToContainText("Kemasan rusak")
	san_e2e.Expect(ret.TestID("doc-line")).ToContainText(nameA)
	san_e2e.Expect(ret.TestID("doc-line")).ToContainText("/1 box/")
	san_e2e.Expect(ret.TestID("doc-line")).ToContainText("Batch LA-" + m)

	// Bayar: the owner picks "Di luar akun". The bill is settled by it, the
	// bank's balance does not move, and the payment says so and who paid.
	p.Role("button", "Bayar").First().Click()
	pay := p.Role("dialog", "Catat pembayaran")
	san_e2e.Expect(pay).ToBeVisible()
	pay.Role("combobox", "/^Dari akun/").Click() // the bill picker is a combobox too
	p.Role("option", "/Di luar akun/").Click()
	san_e2e.Expect(pay).ToContainText("tidak ada saldo akun yang berkurang")
	stinShot(p, "restock29-pay-outside-desktop")
	pay.Role("button", "Bayar").Click()
	san_e2e.Expect(pay).ToBeHidden()
	pays := p.TestID("card-payments")
	san_e2e.Expect(pays.TestID("po-payment")).ToHaveCount(1)
	san_e2e.Expect(pays.TestID("po-payment")).ToContainText("Di luar akun")
	san_e2e.Expect(pays.TestID("po-payment")).ToContainText("oleh ")
	if got := finBalance(t, s, bank.GetId()); got != 1_000_000 {
		t.Fatalf("the bank's balance moved to %d on a payment outside the accounts", got)
	}
	got := rpc(s.As.POs.GetPurchaseOrder(ctx, connect.NewRequest(&purchasingv1.GetPurchaseOrderRequest{Id: o.GetId()}))).
		Must(t, "GetPurchaseOrder").GetOrder()
	if got.GetPaidAmount() == 0 || got.GetOutstanding() != 0 {
		t.Fatalf("after paying outside the accounts: paid %d, outstanding %d", got.GetPaidAmount(), got.GetOutstanding())
	}

	pays.ScrollIntoView()
	stinShot(p, "restock29-detail-desktop")
	// The same page on a phone: no sideways scroll.
	ph := s.OwnerPage(t, Phone())
	ph.Goto("/purchasing/" + o.GetId())
	san_e2e.Expect(ph.TestID("card-receipts").TestID("doc-line").First()).ToBeVisible()
	NoSideScroll(t, ph)
	ph.TestID("card-receipts").ScrollIntoView()
	stinShot(ph, "restock29-detail-phone")
}

// acceptance: RESTOCK-30
func TestV2RestockDoc_AdminPaysFromAnAccount(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	sup := s.Supplier(t, "AS"+m, "Pemasok Admin "+m)
	a := s.Product(t, "AA-"+m, "Obat Admin A "+m, "tablet", 3000, Unit("box", 30, 80000))
	b := s.Product(t, "AB-"+m, "Obat Admin B "+m, "botol", 4000)
	finAccount(t, s, financev1.AccountType_ACCOUNT_TYPE_BANK, "Bank Admin "+m, 500_000, 0)
	o := docSentPO(t, s, sup, a, b)

	admin := s.User(t, authv1.Role_ROLE_PHARMACIST, "Admin "+m)
	p := s.Page(t, s.Login(t, admin.Email, admin.Password), s.MainWarehouse)
	p.Goto("/purchasing/" + o.GetId())
	p.Role("button", "Bayar").First().Click()
	pay := p.Role("dialog", "Catat pembayaran")
	san_e2e.Expect(pay).ToBeVisible()
	pay.Role("combobox", "/^Dari akun/").Click() // the bill picker is a combobox too
	san_e2e.Expect(p.Role("option", "/Bank Admin/")).ToBeVisible()
	san_e2e.Expect(p.Role("option", "/Di luar akun/")).ToHaveCount(0)
	stinShot(p, "restock30-admin-pay-desktop")
	p.Press("Escape")

	// The server holds the same line: an admin's payment without an account
	// is refused while the shop keeps one.
	_, err := s.Clients(s.Login(t, admin.Email, admin.Password)).Payments.PayPurchase(context.Background(),
		connect.NewRequest(&purchasingv1.PayPurchaseRequest{PurchaseOrderId: o.GetId(), Amount: 1000}))
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("an admin paying outside the accounts: err %v, want FailedPrecondition", err)
	}
}

// acceptance: RESTOCK-31
func TestV2RestockDoc_SupplierShortcuts(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	sup := s.Supplier(t, "SS"+m, "Pemasok Pintas "+m)
	other := s.Supplier(t, "SO"+m, "Pemasok Lain "+m)
	x := s.Product(t, "SX-"+m, "Obat Sepakat X "+m, "pcs", 9000)
	y := s.Product(t, "SY-"+m, "Obat Sepakat Y "+m, "pcs", 9000)
	for _, ag := range []struct {
		sup *inventoryv1.Supplier
		p   *inventoryv1.Product
	}{{sup, x}, {other, y}} {
		rpc(s.As.Agreements.CreatePriceAgreement(context.Background(), connect.NewRequest(&inventoryv1.CreatePriceAgreementRequest{
			SupplierId: ag.sup.GetId(), ProductId: ag.p.GetId(), ProductUnitId: BaseUnitID(t, ag.p), Price: 5000,
		}))).Must(t, "CreatePriceAgreement")
	}

	p := s.OwnerPage(t)
	p.Goto("/inventory/suppliers/" + sup.GetId())
	p.TestID("detail-header").Role("button", "PO baru").Click()
	p.ExpectURL(`/purchasing/new\?supplier=` + sup.GetId() + `$`)
	san_e2e.Expect(p.TestID("po-supplier-chosen")).ToContainText("Pemasok Pintas " + m)

	p.Goto("/inventory/suppliers/" + sup.GetId() + "?tab=agreements")
	p.TestID("manage-agreements").Click()
	p.ExpectURL(`/inventory/price-agreements\?supplier=` + sup.GetId() + `$`)
	san_e2e.Expect(p.Text("/Obat Sepakat X " + m + "/").First()).ToBeVisible()
	san_e2e.Expect(p.Text("/Obat Sepakat Y " + m + "/")).ToHaveCount(0)
}

// acceptance: RESTOCK-32
func TestV2RestockDoc_FormKeptAndBaseCost(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	sup := s.Supplier(t, "KS"+m, "Pemasok Simpan "+m)
	a := s.Product(t, "KA-"+m, "Obat Simpan A "+m, "tablet", 3000, Unit("box", 30, 80000))

	p := s.OwnerPage(t)
	p.Goto("/purchasing/new?supplier=" + sup.GetId())
	san_e2e.Expect(p.TestID("po-kept")).ToHaveCount(0)
	p.TestID("po-line-search").Fill(a.GetName())
	p.TestID("po-line-results").Role("button", "/"+a.GetName()+"/").Click()
	chooseValue(p.TestID("po-line-1-unit"), docUnitID(t, a, "box"))
	p.TestID("po-line-1-qty").Fill("3")
	p.TestID("po-line-1-price").Fill("60000")
	// Harga / satuan dasar: 60 000 a box of 30 = 2 000 a tablet.
	san_e2e.Expect(p.TestID("po-line-1-base")).ToContainText(dashMoney(2000))
	san_e2e.Expect(p.TestID("po-line-1-base")).ToContainText("tablet")
	stinShot(p, "restock32-form-desktop")

	// A refresh does not lose it: the form offers it back.
	p.Reload()
	kept := p.TestID("po-kept")
	san_e2e.Expect(kept).ToBeVisible()
	san_e2e.Expect(kept).ToContainText("Pemasok Simpan " + m)
	stinShot(p, "restock32-kept-desktop")
	p.TestID("po-kept-resume").Click()
	san_e2e.Expect(kept).ToBeHidden()
	san_e2e.Expect(p.TestID("po-line-1")).ToContainText(a.GetName())
	san_e2e.Expect(p.TestID("po-line-1-qty")).ToHaveValue("3")
	san_e2e.Expect(p.TestID("po-line-1-price")).ToHaveValue("/60[.,]?000/")

	// Saved: nothing is offered next time.
	p.Role("button", "Simpan draf").Click()
	p.ExpectURL(`/purchasing/[0-9a-f-]{36}$`)
	p.Goto("/purchasing/new")
	san_e2e.Expect(p.TestID("po-line-search")).ToBeVisible()
	san_e2e.Expect(p.TestID("po-kept")).ToHaveCount(0)

	// Buang forgets one.
	p.TestID("po-line-search").Fill(a.GetName())
	p.TestID("po-line-results").Role("button", "/"+a.GetName()+"/").Click()
	p.Reload()
	san_e2e.Expect(p.TestID("po-kept")).ToBeVisible()
	p.TestID("po-kept-discard").Click()
	san_e2e.Expect(p.TestID("po-kept")).ToHaveCount(0)
	p.Reload()
	san_e2e.Expect(p.TestID("po-line-search")).ToBeVisible()
	san_e2e.Expect(p.TestID("po-kept")).ToHaveCount(0)

	// The form on a phone keeps the column readable, no sideways scroll.
	ph := s.OwnerPage(t, Phone())
	ph.Goto("/purchasing/new?supplier=" + sup.GetId())
	ph.TestID("po-line-search").Fill(a.GetName())
	ph.TestID("po-line-results").Role("button", "/"+a.GetName()+"/").Click()
	san_e2e.Expect(ph.TestID("po-line-1-base")).ToContainText("Harga / satuan dasar")
	NoSideScroll(t, ph)
	stinShot(ph, "restock32-form-phone")
}
