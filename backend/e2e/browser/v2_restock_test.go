package browser

import (
	"context"
	"strings"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	purchasingv1 "github.com/justmart/backend/gen/purchasing_iface/v1"
)

// Restok screens of frontend_v2 (/purchasing, /purchasing/new,
// /purchasing/:id), owner.

// dashRestockShop seeds a supplier with an agreed price of 5 000 per pcs on
// product A, and product B without one.
func dashRestockShop(t *testing.T) (s *Shop, m string, sup *inventoryv1.Supplier, a, b *inventoryv1.Product) {
	t.Helper()
	s = NewShop(t, V2())
	m = marker()
	sup = s.Supplier(t, "RS"+m, "Pemasok Restok "+m)
	a = s.Product(t, "RA-"+m, "Obat Restok A "+m, "pcs", 9000)
	b = s.Product(t, "RB-"+m, "Obat Restok B "+m, "pcs", 4000)
	rpc(s.As.Agreements.CreatePriceAgreement(context.Background(), connect.NewRequest(&inventoryv1.CreatePriceAgreementRequest{
		SupplierId: sup.GetId(), ProductId: a.GetId(), ProductUnitId: BaseUnitID(t, a), Price: 5000,
	}))).Must(t, "CreatePriceAgreement")
	return s, m, sup, a, b
}

// dashActionCount is the restock list's "Perlu tindakan" chip, as a pattern
// of its text with n (0 may show as no number).
func dashActionCount(n int) string {
	if n == 0 {
		return `/^Perlu tindakan\s*0?$/`
	}
	return `/^Perlu tindakan\s*` + string(rune('0'+n)) + `$/`
}

// dashReceiveLine fills one line of the Terima barang dialog: qty, batch and
// expiry (as printed on the pack).
func dashReceiveLine(dlg san_e2e.Locator, name, qty, batch string) {
	dlg.Role("textbox", "Datang "+name).Fill(qty)
	if batch != "" {
		dlg.Role("textbox", "/^No\\.? ?[Bb]atch.* "+name+"$|^Batch.* "+name+"$/").Fill(batch)
		dlg.Role("textbox", "/^(Tanggal )?[Kk]edaluwarsa.* "+name+"$/").Fill("31/12/2099")
	}
}

// acceptance: RESTOCK-21
func TestV2Dash_RestockDesktopFlow(t *testing.T) {
	t.Parallel()
	s, m, _, a, b := dashRestockShop(t)
	nameA, nameB := a.GetName(), b.GetName()

	list := s.OwnerPage(t) // the list, to read the Perlu tindakan count
	countIs := func(n int) {
		t.Helper()
		list.Goto("/purchasing")
		san_e2e.Expect(list.TestID("quick-action")).ToHaveText(dashActionCount(n))
	}
	countIs(0)

	p := s.OwnerPage(t)
	p.Goto("/purchasing")
	p.Role("button", "Buat PO").First().Click()
	p.ExpectURL(`/purchasing/new$`)

	// Supplier, then the two products.
	p.TestID("po-supplier").Fill("Pemasok Restok " + m)
	p.Role("button", "/Pemasok Restok "+m+"/").Click()
	san_e2e.Expect(p.TestID("po-supplier-chosen")).ToContainText("Pemasok Restok " + m)
	p.TestID("po-line-search").Fill(nameA)
	p.TestID("po-line-results").Role("button", "/"+nameA+"/").Click()
	p.TestID("po-line-search").Fill(nameB)
	p.TestID("po-line-results").Role("button", "/"+nameB+"/").Click()
	san_e2e.Expect(p.TestID("po-line-2")).ToContainText(nameB)

	// A starts on the agreed 5 000; above it the line warns.
	san_e2e.Expect(p.TestID("po-line-1-price")).ToHaveValue("/5[.,]?000/")
	p.TestID("po-line-1-qty").Fill("10")
	p.TestID("po-line-1-price").Fill("6000")
	san_e2e.Expect(p.TestID("po-line-1-over")).ToContainText("Di atas harga kesepakatan")
	san_e2e.Expect(p.TestID("po-line-1-over")).ToContainText(dashMoney(5000))
	p.TestID("po-line-2-qty").Fill("5")
	p.TestID("po-line-2-price").Fill("2000")
	san_e2e.Expect(p.TestID("po-line-2")).ToContainText(dashMoney(10000))
	// 10 x 6 000 + 5 x 2 000
	const total = int64(70000)
	san_e2e.Expect(p.TestID("form-page-save-bar")).ToContainText(dashMoney(total))

	// Simpan & kirim: the order's page, Dikirim.
	p.Role("button", "Simpan & kirim").Click()
	p.ExpectURL(`/purchasing/[0-9a-f-]{36}$`)
	id := p.URL()[strings.LastIndex(p.URL(), "/")+1:]
	san_e2e.Expect(p.Text("/dikirim ke pemasok$/")).ToBeVisible()
	head := p.TestID("detail-header")
	san_e2e.Expect(head).ToContainText("Dikirim")
	stepIs := func(key, state string) {
		t.Helper()
		san_e2e.Expect(p.TestID("step-"+key)).ToHaveAttr("data-state", state)
	}
	stepIs("sent", "done")
	stepIs("received", "current")
	san_e2e.Expect(p.TestID("po-totals")).ToContainText(dashMoney(total))
	countIs(1)

	// Terima barang: A only (B stays to come).
	p.Role("button", "Terima barang").First().Click()
	dlg := p.TestID("receive-dialog")
	san_e2e.Expect(dlg).ToBeVisible()
	dashReceiveLine(dlg, nameA, "10", "LA-"+m)
	dashReceiveLine(dlg, nameB, "0", "")
	dlg.Role("button", "/^Terima 10/").Click()
	san_e2e.Expect(dlg).ToBeHidden()
	san_e2e.Expect(head).ToContainText("Sebagian Diterima")
	stepIs("received", "current")
	san_e2e.Expect(p.TestID("step-received")).ToContainText("Diterima")
	countIs(1)

	// Terima sisa: B comes in, the order is received and owed in full.
	p.Role("button", "Terima sisa").First().Click()
	dlg = p.TestID("receive-dialog")
	san_e2e.Expect(dlg).ToBeVisible()
	san_e2e.Expect(dlg.Text("/" + nameA + "/")).ToHaveCount(0)
	dashReceiveLine(dlg, nameB, "5", "LB-"+m)
	dlg.Role("button", "/^Terima 5/").Click()
	san_e2e.Expect(dlg).ToBeHidden()
	san_e2e.Expect(head).ToContainText("Diterima")
	stepIs("received", "done")
	stepIs("paid", "current")
	san_e2e.Expect(p.TestID("po-owed")).ToContainText(dashMoney(total))
	countIs(1)

	// Batalkan penerimaan: B's delivery (recorded by mistake, untouched) is
	// undone and the order opens again. (Only before the bill is paid: a paid
	// order's deliveries can only go back as a return, the server's rule.)
	p.TestID("card-receipts").Role("button", "Batalkan").First().Click()
	cancel := p.TestID("cancel-receipt-dialog")
	san_e2e.Expect(cancel).ToBeVisible()
	san_e2e.Expect(cancel).ToContainText(nameB)
	cancel.Role("textbox", "").Fill("Terinput dua kali")
	cancel.Role("button", "Batalkan penerimaan").Click()
	san_e2e.Expect(cancel).ToBeHidden()
	san_e2e.Expect(p.Text("Penerimaan dibatalkan")).ToBeVisible()
	san_e2e.Expect(head).ToContainText("Sebagian Diterima")
	stepIs("received", "current")
	san_e2e.Expect(p.TestID("card-receipts")).ToContainText("Dibatalkan: Terinput dua kali")
	countIs(1)

	// Terima sisa again: B comes in for real.
	p.Role("button", "Terima sisa").First().Click()
	dlg = p.TestID("receive-dialog")
	san_e2e.Expect(dlg).ToBeVisible()
	dashReceiveLine(dlg, nameB, "5", "LB2-"+m)
	dlg.Role("button", "/^Terima 5/").Click()
	san_e2e.Expect(dlg).ToBeHidden()
	stepIs("received", "done")
	san_e2e.Expect(p.TestID("po-owed")).ToContainText(dashMoney(total))

	// Bayar: the whole bill.
	p.Role("button", "Bayar").First().Click()
	pay := p.Role("dialog", "Catat pembayaran")
	san_e2e.Expect(pay).ToBeVisible()
	pay.Role("button", "Bayar").Click()
	san_e2e.Expect(pay).ToBeHidden()
	san_e2e.Expect(p.TestID("po-owed")).ToBeHidden()
	stepIs("paid", "done")
	san_e2e.Expect(p.TestID("card-payments")).ToContainText(dashMoney(total))
	countIs(0)

	// Retur barang: the supplier return form with this order's lots (card
	// RT2): 2 of A set aside (2 x 6 000); the bill changes once it is settled.
	poURL := p.URL()
	p.TestID("detail-header").Role("button", "Aksi lain").Click()
	p.Role("menuitem", "Retur barang").Click()
	p.ExpectURL(`/supplier-returns/new`)
	form := p.TestID("return-form")
	lineB := form.CSS(`[data-testid^="return-line-"]`).Filter(nameB)
	lineB.Role("button", "Hapus "+nameB).Click()
	lineA := form.CSS(`[data-testid^="return-line-"]`).Filter(nameA)
	lineA.TestID("return-qty").Fill("2")
	choose(lineA.TestID("return-reason"), "Rusak")
	san_e2e.Expect(p.TestID("return-total")).ToContainText(dashMoney(12000))
	p.Role("button", "Simpan retur").Click()
	p.ExpectURL(`/supplier-returns/[0-9a-f-]{36}$`)
	san_e2e.Expect(p.TestID("detail-header")).ToContainText("Disiapkan")
	p.Goto(poURL[len(s.URL):])
	san_e2e.Expect(p.TestID("card-returns")).ToContainText(dashMoney(12000))
	san_e2e.Expect(p.TestID("card-returns")).ToContainText("Disiapkan")
	countIs(0)

	// The API agrees.
	o := rpc(s.As.POs.GetPurchaseOrder(context.Background(), connect.NewRequest(&purchasingv1.GetPurchaseOrderRequest{Id: id}))).
		Must(t, "GetPurchaseOrder").GetOrder()
	if o.GetStatus() == purchasingv1.POStatus_PO_STATUS_PARTIALLY_RECEIVED || o.GetStatus() == purchasingv1.POStatus_PO_STATUS_SENT || o.GetOrderedTotal() != total || o.GetReturnedAmount() != 0 {
		t.Fatalf("order after the flow: status %v total %d returned %d", o.GetStatus(), o.GetOrderedTotal(), o.GetReturnedAmount())
	}
}

// acceptance: RESTOCK-22
func TestV2Dash_RestockPhoneScreens(t *testing.T) {
	t.Parallel()
	s, _, sup, a, _ := dashRestockShop(t)
	o := rpc(s.As.POs.CreatePurchaseOrder(context.Background(), connect.NewRequest(&purchasingv1.CreatePurchaseOrderRequest{
		SupplierId: sup.GetId(),
		Items:      []*purchasingv1.PurchaseOrderItemInput{{ProductId: a.GetId(), OrderedQty: 10, PackCostPrice: 5000}},
	}))).Must(t, "CreatePurchaseOrder").GetOrder()
	rpc(s.As.POs.SendPurchaseOrder(context.Background(), connect.NewRequest(&purchasingv1.SendPurchaseOrderRequest{Id: o.GetId()}))).
		Must(t, "SendPurchaseOrder")

	p := s.OwnerPage(t, Phone())

	// The list: one status button, one filter button, the round +.
	p.Goto("/purchasing")
	san_e2e.Expect(p.Text("/" + o.GetPoNo() + "/").First()).ToBeVisible()
	san_e2e.Expect(p.TestID("quick-filter-button")).ToHaveCount(1)
	san_e2e.Expect(p.TestID("quick-filter-button")).ToContainText("Perlu tindakan")
	san_e2e.Expect(p.CSS(`[data-testid="quick-filter"] [role="radio"]`)).ToHaveCount(0) // no chip row
	san_e2e.Expect(p.TestID("filter-sheet-button")).ToHaveCount(1)
	san_e2e.Expect(p.TestID("filter")).ToHaveCount(0) // the desktop Filter is gone
	fab := p.TestID("page-fab")
	san_e2e.Expect(fab).ToHaveAttr("aria-label", "Buat PO")
	if r := fab.BoundingBox(); dashAbs(r.Width-r.Height) > 1 {
		t.Fatalf("the + is not round: %+v", r)
	}
	NoSideScroll(t, p)

	// An order: the main action in the bottom action bar.
	p.Text("/" + o.GetPoNo() + "/").First().Click()
	p.ExpectURL(`/purchasing/` + o.GetId() + `$`)
	bar := p.TestID("action-bar")
	san_e2e.Expect(bar.Role("button", "Terima barang")).ToBeVisible()
	NoSideScroll(t, p)

	// The form: its save bar at the bottom.
	p.Goto("/purchasing/new")
	form := p.TestID("form-page-actions")
	san_e2e.Expect(form.Role("button", "Simpan & kirim")).ToBeVisible()
	san_e2e.Expect(form.Role("button", "Simpan draf")).ToBeVisible()
	if r := form.BoundingBox(); r.Y+r.Height < 844-2 {
		t.Fatalf("the form's action bar %+v does not sit at the bottom of the 844 px screen", r)
	}
	p.TestID("po-line-search").Fill(a.GetName())
	p.TestID("po-line-results").Role("button", "/"+a.GetName()+"/").Click()
	san_e2e.Expect(p.TestID("po-line-1")).ToContainText(a.GetName())
	NoSideScroll(t, p)
}
