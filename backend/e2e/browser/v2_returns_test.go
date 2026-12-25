package browser

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/glebarez/sqlite"
	"github.com/wargasipil/san_e2e"
	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	purchasingv1 "github.com/justmart/backend/gen/purchasing_iface/v1"
)

// Retur ke pemasok screens of frontend_v2 (card RT2): picking lots on the
// Batch page, the return form, the document with Kirim / Selesaikan / Batal,
// the list, the supplier's "Retur & saldo" and Bayar with the credit.

// retShot saves a screenshot once animations have settled.
func retShot(p *san_e2e.Page, name string) {
	p.Evaluate(`new Promise(r => setTimeout(r, 800))`, nil)
	dir := filepath.Join("e2e-artifacts", "shots")
	_ = os.MkdirAll(dir, 0o755)
	p.Screenshot(filepath.Join(dir, name+".png"))
}

// retSoon is an expiry a month ahead: such lots are on the Batch page's
// default chip (Perlu tindakan).
func retSoon() string { return time.Now().AddDate(0, 0, 20).Format("2006-01-02") }

// retLot puts a lot of p from sup (nil = none) into MAIN.
func retLot(t *testing.T, s *Shop, p *inventoryv1.Product, sup *inventoryv1.Supplier, batch string, qty, cost int64) *inventoryv1.Batch {
	t.Helper()
	supID := ""
	if sup != nil {
		supID = sup.GetId()
	}
	return rpc(s.As.Batches.CreateBatch(context.Background(), connect.NewRequest(&inventoryv1.CreateBatchRequest{
		ProductId: p.GetId(), SupplierId: supID, BatchNumber: batch, ExpiryDate: retSoon(), CostPrice: cost, InitialQuantity: qty,
	}))).Must(t, "CreateBatch").GetBatch()
}

// retHold sets qty base units of a lot aside on a new Disiapkan return.
func retHold(t *testing.T, s *Shop, b *inventoryv1.Batch, qty int32) *purchasingv1.PurchaseReturn {
	t.Helper()
	return rpc(s.As.Returns.CreateSupplierReturn(context.Background(), connect.NewRequest(&purchasingv1.CreateSupplierReturnRequest{
		Lines: []*purchasingv1.SupplierReturnLineInput{{BatchId: b.GetId(), Qty: qty, Reason: purchasingv1.ReturnReason_RETURN_REASON_DAMAGED}},
	}))).Must(t, "CreateSupplierReturn").GetPurchaseReturn()
}

// retPick ticks a lot's checkbox in the desktop Batch table.
func retPick(p *san_e2e.Page, batch string) {
	p.TestID("data-row").Filter(batch).TestID("row-checkbox").Click()
}

// acceptance: RET-31
func TestV2Returns_PickSendSettlePayWithCredit(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	supA := s.Supplier(t, "RA"+m, "Sumber Jaya "+m)
	pA := s.Product(t, "RTA-"+m, "Amoxi Retur "+m, "pcs", 1500, Unit("box", 10, 15000))
	pB := s.Product(t, "RTB-"+m, "Para Retur "+m, "pcs", 3000)
	pC := s.Product(t, "RTC-"+m, "Pengganti Retur "+m, "pcs", 2000)
	retLot(t, s, pA, supA, "A1-"+m, 20, 1000)
	retLot(t, s, pB, supA, "B1-"+m, 10, 2000)
	// An unpaid order of the supplier: 30 x 1 000 = 30 000.
	po := rpc(s.As.POs.CreatePurchaseOrder(context.Background(), connect.NewRequest(&purchasingv1.CreatePurchaseOrderRequest{
		SupplierId: supA.GetId(),
		Items:      []*purchasingv1.PurchaseOrderItemInput{{ProductId: pC.GetId(), OrderedQty: 30, PackCostPrice: 1000}},
	}))).Must(t, "CreatePurchaseOrder").GetOrder()
	rpc(s.As.POs.SendPurchaseOrder(context.Background(), connect.NewRequest(&purchasingv1.SendPurchaseOrderRequest{Id: po.GetId()}))).Must(t, "SendPurchaseOrder")

	p := s.OwnerPage(t)
	// Batch page: tick both lots; the bar says they are all from one supplier.
	p.Goto("/inventory/batches")
	retPick(p, "A1-"+m)
	retPick(p, "B1-"+m)
	bar := p.TestID("pick-bar")
	san_e2e.Expect(bar).ToContainText("2 batch dipilih")
	san_e2e.Expect(bar).ToContainText("semua dari " + supA.GetName())
	san_e2e.Expect(p.TestID("pick-return")).ToBeEnabled()
	retShot(p, "ret6-batch-picked-desktop")
	p.TestID("pick-return").Click()

	// The form: both lots, qty in any unit, a reason each, the total.
	p.ExpectURL(`/supplier-returns/new`)
	form := p.TestID("return-form")
	lineA := form.TestID("return-line-A1-" + m)
	lineB := form.TestID("return-line-B1-" + m)
	san_e2e.Expect(lineA).ToContainText(pA.GetName())
	san_e2e.Expect(lineA.TestID("return-qty")).ToHaveValue("2") // 20 pcs = 2 box
	lineA.TestID("return-qty").Fill("1")
	choose(lineA.TestID("return-reason"), "Rusak")
	choose(lineB.TestID("return-reason"), "Kedaluwarsa")
	san_e2e.Expect(p.TestID("return-total")).ToContainText(dashMoney(30000))
	retShot(p, "ret2-form-desktop")
	p.Role("button", "Simpan retur").Click()

	// Disiapkan: the document; the lot shows what is set aside.
	p.ExpectURL(`/supplier-returns/[0-9a-f-]{36}$`)
	docURL := p.URL()
	san_e2e.Expect(p.TestID("detail-header")).ToContainText("Disiapkan")
	san_e2e.Expect(p.TestID("card-lines")).ToContainText(pA.GetName())
	retShot(p, "ret1-doc-prepared-desktop")
	p.Goto("/inventory/batches")
	san_e2e.Expect(p.TestID("data-row").Filter("A1-" + m).TestID("held-chip")).ToContainText("1 box disisihkan · RTN-")

	// Kirim.
	p.Goto(docURL[len(s.URL):])
	p.TestID("detail-header").Role("button", "Kirim").Click()
	send := p.TestID("send-dialog")
	send.Role("button", "Kirim").Click()
	san_e2e.Expect(send).ToBeHidden()
	san_e2e.Expect(p.TestID("rstep-done")).ToHaveAttr("data-state", "current")
	san_e2e.Expect(p.TestID("rstep-done")).ToContainText("Selesai 0/2")

	// Selesaikan: A by another product at an agreed 8 000 (loss 2 000), B as
	// money kept as the supplier's credit.
	p.TestID("detail-header").Role("button", "Selesaikan").Click()
	dlg := p.TestID("settle-dialog")
	sa := dlg.TestID("settle-line-A1-" + m)
	sa.Text("Ganti barang").Click()
	sa.Role("button", "Ganti").Click()
	sa.TestID("settle-product").Fill(pC.GetSku())
	sa.Role("button", "/"+pC.GetName()+"/").Click()
	sa.TestID("settle-value").Fill("8000")
	sa.TestID("settle-qty").Fill("10")
	sa.TestID("settle-batch").Fill("R1-" + m)
	sa.TestID("settle-expiry").Fill("11/2028")
	san_e2e.Expect(sa.TestID("settle-loss")).ToContainText(dashMoney(2000))
	sb := dlg.TestID("settle-line-B1-" + m)
	sb.Text("Uang / kredit").Click()
	dlg.TestID("settle-form-credit").Click()
	retShot(p, "ret3-settle-desktop")
	dlg.Role("button", "Simpan").Click()
	san_e2e.Expect(dlg).ToBeHidden()
	san_e2e.Expect(p.TestID("detail-header")).ToContainText("Selesai")
	san_e2e.Expect(p.TestID("set-replace")).ToContainText(dashMoney(8000))
	san_e2e.Expect(p.TestID("set-credit")).ToContainText(dashMoney(20000))
	san_e2e.Expect(p.TestID("set-loss")).ToContainText(dashMoney(2000))
	retShot(p, "ret1-doc-done-desktop")
	repl := rpc(s.As.Batches.ListBatches(context.Background(), connect.NewRequest(&inventoryv1.ListBatchesRequest{ProductId: pC.GetId(), OnlyInStock: true}))).
		Must(t, "ListBatches").GetBatches()
	if len(repl) != 1 || repl[0].GetBatchNumber() != "R1-"+m || repl[0].GetCurrentQuantity() != 10 || repl[0].GetCostPrice() != 800 {
		t.Fatalf("replacement lot: %+v", repl)
	}

	// The supplier's Retur & saldo.
	p.Goto("/inventory/suppliers/" + supA.GetId() + "?tab=returns")
	san_e2e.Expect(p.TestID("credit-tiles")).ToContainText(dashMoney(20000))
	san_e2e.Expect(p.TestID("credit-history")).ToContainText("Masuk dari retur RTN-")
	san_e2e.Expect(p.TestID("credit-returns")).ToContainText("Selesai")
	retShot(p, "ret5-supplier-desktop")

	// Bayar: the credit first (20 000), 10 000 from the account.
	p.TestID("detail-header").Role("button", "Bayar").Click()
	pay := p.Role("dialog", "Catat pembayaran")
	san_e2e.Expect(pay.TestID("pay-credit")).ToBeVisible()
	san_e2e.Expect(pay.TestID("pay-credit-amount")).ToHaveValue("20.000")
	san_e2e.Expect(pay).ToContainText("Lunas: saldo")
	retShot(p, "ret5-pay-desktop")
	pay.Role("button", "Bayar").Click()
	san_e2e.Expect(pay).ToBeHidden()
	san_e2e.Expect(p.TestID("credit-history")).ToContainText("Dipakai bayar " + po.GetPoNo())
	cr := rpc(s.As.Returns.GetSupplierCredit(context.Background(), connect.NewRequest(&purchasingv1.GetSupplierCreditRequest{SupplierId: supA.GetId()}))).
		Must(t, "GetSupplierCredit")
	o := rpc(s.As.POs.GetPurchaseOrder(context.Background(), connect.NewRequest(&purchasingv1.GetPurchaseOrderRequest{Id: po.GetId()}))).Must(t, "GetPurchaseOrder").GetOrder()
	if cr.GetBalance() != 0 || o.GetPaidAmount() != 30000 {
		t.Fatalf("after Bayar: credit %d, paid %d", cr.GetBalance(), o.GetPaidAmount())
	}

	// The list (desktop) and the phone screens of the same documents.
	p.Goto("/supplier-returns?q=all")
	san_e2e.Expect(p.TestID("return-list")).ToContainText(supA.GetName())
	retShot(p, "ret4-list-desktop")
	ph := s.OwnerPage(t, Phone())
	ph.Goto(docURL[len(s.URL):])
	san_e2e.Expect(ph.TestID("return-lines-cards")).ToContainText(pA.GetName())
	NoSideScroll(t, ph)
	retShot(ph, "ret1-doc-phone")
	ph.Goto("/inventory/suppliers/" + supA.GetId() + "?tab=returns")
	san_e2e.Expect(ph.TestID("credit-tiles")).ToBeVisible()
	NoSideScroll(t, ph)
	retShot(ph, "ret5-supplier-phone")
}

// acceptance: RET-32
func TestV2Returns_CancelReleasesStock(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	sup := s.Supplier(t, "RC"+m, "Pemasok Batal "+m)
	pr := s.Product(t, "RTX-"+m, "Obat Batal "+m, "pcs", 1500)
	lot := retLot(t, s, pr, sup, "L1-"+m, 10, 1000)
	r := retHold(t, s, lot, 4)

	p := s.OwnerPage(t)
	p.Goto("/inventory/batches")
	row := p.TestID("data-row").Filter("L1-" + m)
	san_e2e.Expect(row.TestID("held-chip")).ToContainText("4 pcs disisihkan · " + r.GetReturnNo())
	san_e2e.Expect(row).ToContainText("6")

	p.Goto("/supplier-returns/" + r.GetId())
	p.TestID("detail-header").Role("button", "Aksi lain").Click()
	p.Role("menuitem", "Batal retur").Click()
	dlg := p.TestID("cancel-dialog")
	dlg.CSS("input[name=reason]").Fill("Salah pilih batch") // a reason is required since v2.1.1 (BF2)
	dlg.Role("button", "Batal retur").Click()
	san_e2e.Expect(dlg).ToBeHidden()
	san_e2e.Expect(p.TestID("detail-header")).ToContainText("Batal")
	san_e2e.Expect(p.TestID("rstep-cancelled")).ToBeVisible()

	p.Goto("/inventory/batches")
	row = p.TestID("data-row").Filter("L1-" + m)
	san_e2e.Expect(row.TestID("held-chip")).ToHaveCount(0)
	san_e2e.Expect(row).ToContainText("10")
	b := rpc(s.As.Batches.GetBatch(context.Background(), connect.NewRequest(&inventoryv1.GetBatchRequest{Id: lot.GetId()}))).Must(t, "GetBatch").GetBatch()
	if b.GetHeldQty() != 0 || b.GetCurrentQuantity() != 10 {
		t.Fatalf("after Batal: held %d, stock %d", b.GetHeldQty(), b.GetCurrentQuantity())
	}
}

// acceptance: RET-33
func TestV2Returns_CashierHasNoEntry(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	sup := s.Supplier(t, "RK"+m, "Pemasok Kasir "+m)
	pr := s.Product(t, "RTK-"+m, "Obat Kasir "+m, "pcs", 1500)
	lot := retLot(t, s, pr, sup, "K1-"+m, 10, 1000)
	r := retHold(t, s, lot, 2)
	u := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir Retur "+m)
	tok := s.Login(t, u.Email, u.Password)

	p := s.Page(t, tok, s.MainWarehouse)
	p.Goto("/products/" + pr.GetId() + "?tab=batches")
	san_e2e.Expect(p.Text("/K1-" + m + "/").First()).ToBeVisible()
	san_e2e.Expect(p.TestID("row-checkbox")).ToHaveCount(0)
	san_e2e.Expect(p.TestID("pick-bar")).ToHaveCount(0)
	san_e2e.Expect(p.Text("Retur ke pemasok")).ToHaveCount(0)
	p.Goto("/supplier-returns/" + r.GetId())
	san_e2e.Expect(p.Text("Anda tidak punya akses ke halaman ini")).ToBeVisible()
	p.Goto("/supplier-returns")
	san_e2e.Expect(p.Text("Anda tidak punya akses ke halaman ini")).ToBeVisible()

	c := s.Clients(tok)
	_, err := c.Returns.ListPurchaseReturns(context.Background(), connect.NewRequest(&purchasingv1.ListPurchaseReturnsRequest{}))
	var ce *connect.Error
	if !errors.As(err, &ce) || ce.Code() != connect.CodePermissionDenied {
		t.Fatalf("ListPurchaseReturns as a cashier: %v", err)
	}
	_, err = c.Returns.CreateSupplierReturn(context.Background(), connect.NewRequest(&purchasingv1.CreateSupplierReturnRequest{
		Lines: []*purchasingv1.SupplierReturnLineInput{{BatchId: lot.GetId(), Qty: 1, Reason: purchasingv1.ReturnReason_RETURN_REASON_DAMAGED}},
	}))
	if !errors.As(err, &ce) || ce.Code() != connect.CodePermissionDenied {
		t.Fatalf("CreateSupplierReturn as a cashier: %v", err)
	}
}

// acceptance: RET-34
func TestV2Returns_TwoSuppliersHint(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	supA := s.Supplier(t, "RX"+m, "Pemasok X "+m)
	supB := s.Supplier(t, "RY"+m, "Pemasok Y "+m)
	pr := s.Product(t, "RTM-"+m, "Obat Campur "+m, "pcs", 1500)
	retLot(t, s, pr, supA, "X1-"+m, 10, 1000)
	retLot(t, s, pr, supB, "Y1-"+m, 10, 1000)

	p := s.OwnerPage(t)
	p.Goto("/inventory/batches")
	retPick(p, "X1-"+m)
	retPick(p, "Y1-"+m)
	san_e2e.Expect(p.TestID("pick-bar")).ToContainText("dari 2 pemasok")
	san_e2e.Expect(p.TestID("pick-return")).ToBeDisabled()
	san_e2e.Expect(p.TestID("pick-hint")).ToContainText("Pilih batch dari satu pemasok (sekarang 2 pemasok)")
	retShot(p, "ret6-batch-two-suppliers-desktop")

	// Phone: a long press starts picking; the bulk actions are at the bottom.
	ph := s.OwnerPage(t, Phone())
	ph.Goto("/inventory/batches")
	press := func(batch string) {
		ph.Evaluate(`(async () => {
			const el = [...document.querySelectorAll('[data-testid="data-card"] [data-pick-key]')].find((e) => e.textContent.includes(`+"`"+batch+"`"+`));
			const o = { bubbles: true, pointerId: 1, pointerType: "touch", isPrimary: true };
			el.dispatchEvent(new PointerEvent("pointerdown", o));
			await new Promise((r) => setTimeout(r, 700));
			el.dispatchEvent(new PointerEvent("pointerup", o));
			return true;
		})()`, nil)
	}
	san_e2e.Expect(ph.TestID("data-card").Filter("X1-" + m)).ToBeVisible()
	press("X1-" + m)
	san_e2e.Expect(ph.TestID("card-checkbox").First()).ToBeVisible()
	ph.TestID("data-card").Filter("Y1-" + m).TestID("card-checkbox").Click()
	san_e2e.Expect(ph.TestID("pick-bar")).ToContainText("2 batch dipilih")
	san_e2e.Expect(ph.TestID("pick-hint")).ToContainText("Pilih batch dari satu pemasok")
	san_e2e.Expect(ph.TestID("pick-return")).ToBeDisabled()
	NoSideScroll(t, ph)
	retShot(ph, "ret6-batch-picking-phone")
}

// acceptance: RET-35
func TestV2Returns_FromRestockOrder(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	sup := s.Supplier(t, "RP"+m, "Pemasok PO "+m)
	a := s.Product(t, "RPA-"+m, "Obat PO A "+m, "pcs", 1500)
	b := s.Product(t, "RPB-"+m, "Obat PO B "+m, "pcs", 1500)
	o := rpc(s.As.POs.CreatePurchaseOrder(context.Background(), connect.NewRequest(&purchasingv1.CreatePurchaseOrderRequest{
		SupplierId: sup.GetId(),
		Items: []*purchasingv1.PurchaseOrderItemInput{
			{ProductId: a.GetId(), OrderedQty: 10, PackCostPrice: 1000},
			{ProductId: b.GetId(), OrderedQty: 5, PackCostPrice: 2000},
		},
	}))).Must(t, "CreatePurchaseOrder").GetOrder()
	rpc(s.As.POs.SendPurchaseOrder(context.Background(), connect.NewRequest(&purchasingv1.SendPurchaseOrderRequest{Id: o.GetId()}))).Must(t, "SendPurchaseOrder")
	var lines []*purchasingv1.ReceiveLineInput
	for i, it := range o.GetItems() {
		lines = append(lines, &purchasingv1.ReceiveLineInput{PurchaseOrderItemId: it.GetId(), Qty: it.GetOrderedQty(), BatchNumber: []string{"PA-", "PB-"}[i] + m, ExpiryDate: retSoon()})
	}
	rpc(s.As.Receipts.CreateReceipt(context.Background(), connect.NewRequest(&purchasingv1.CreateReceiptRequest{PurchaseOrderId: o.GetId(), Lines: lines}))).Must(t, "CreateReceipt")

	p := s.OwnerPage(t)
	p.Goto("/purchasing/" + o.GetId())
	p.TestID("detail-header").Role("button", "Aksi lain").Click()
	p.Role("menuitem", "Retur barang").Click()
	p.ExpectURL(`/supplier-returns/new`)
	form := p.TestID("return-form")
	san_e2e.Expect(form).ToContainText(o.GetPoNo())
	san_e2e.Expect(form.TestID("return-supplier")).ToHaveValue(sup.GetName())
	la := form.TestID("return-line-PA-" + m)
	lb := form.TestID("return-line-PB-" + m)
	san_e2e.Expect(la).ToBeVisible()
	san_e2e.Expect(lb).ToBeVisible()
	choose(la.TestID("return-reason"), "Tidak laku")
	choose(lb.TestID("return-reason"), "Tidak laku")
	p.Role("button", "Simpan retur").Click()
	p.ExpectURL(`/supplier-returns/[0-9a-f-]{36}$`)
	san_e2e.Expect(p.TestID("detail-header")).ToContainText(o.GetPoNo())

	p.Goto("/purchasing/" + o.GetId())
	san_e2e.Expect(p.TestID("card-returns")).ToContainText("RTN-")
	san_e2e.Expect(p.TestID("card-returns")).ToContainText("Disiapkan")
}

// retBackdateSent moves a sent return's sent_at back, as if it left that day.
func retBackdateSent(t *testing.T, s *Shop, id string, when time.Time) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open("file:"+s.DBPath+"?_pragma=busy_timeout(5000)"), &gorm.Config{Logger: gormlogger.Default.LogMode(gormlogger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, _ := db.DB()
	defer sqlDB.Close()
	res := db.Exec("UPDATE purchase_returns SET sent_at = ? WHERE id = ?", when, id)
	if res.Error != nil || res.RowsAffected != 1 {
		t.Fatalf("backdate return %s: %v (%d rows)", id, res.Error, res.RowsAffected)
	}
}

// acceptance: RET-36
func TestV2Returns_ListOverdueAndBell(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	sup := s.Supplier(t, "RL"+m, "Pemasok Daftar "+m)
	pr := s.Product(t, "RTL-"+m, "Obat Daftar "+m, "pcs", 1500)
	lot := retLot(t, s, pr, sup, "D1-"+m, 30, 1000)
	prepared := retHold(t, s, lot, 2)
	late := retHold(t, s, lot, 3)
	rpc(s.As.Returns.SendSupplierReturn(context.Background(), connect.NewRequest(&purchasingv1.SendSupplierReturnRequest{Id: late.GetId()}))).Must(t, "SendSupplierReturn")
	retBackdateSent(t, s, late.GetId(), time.Now().AddDate(0, 0, -17))
	gone := retHold(t, s, lot, 1)
	rpc(s.As.Returns.CancelSupplierReturn(context.Background(), connect.NewRequest(&purchasingv1.CancelSupplierReturnRequest{Id: gone.GetId(), Reason: "salah input"}))).Must(t, "CancelSupplierReturn")

	p := s.OwnerPage(t)
	p.Goto("/supplier-returns")
	san_e2e.Expect(p.Role("radio", "/^Perlu tindakan\\s*2$/")).ToBeChecked()
	list := p.TestID("return-list")
	san_e2e.Expect(list).ToContainText(prepared.GetReturnNo())
	san_e2e.Expect(list).ToContainText(late.GetReturnNo())
	san_e2e.Expect(p.Text(gone.GetReturnNo())).ToHaveCount(0)
	san_e2e.Expect(p.TestID("data-row").Filter(late.GetReturnNo())).ToContainText("Dikirim · 17 hari")
	san_e2e.Expect(p.TestID("data-row").Filter(late.GetReturnNo()).CSS(`[data-overdue]`)).ToHaveCount(1)
	retShot(p, "ret4-list-action-desktop")
	p.Role("radio", "/^Batal/").Click()
	san_e2e.Expect(list).ToContainText(gone.GetReturnNo())

	// The bell names it once.
	p.Role("button", "/Notifikasi/").First().Click()
	san_e2e.Expect(p.Text("/Retur " + late.GetReturnNo() + " belum selesai 17 hari/")).ToHaveCount(1)
	p.Press("Escape")

	// Selesaikan on the overdue one (the dialog's screenshot), then cancel.
	p.Goto("/supplier-returns/" + late.GetId())
	p.TestID("detail-header").Role("button", "Selesaikan").Click()
	dlg := p.TestID("settle-dialog")
	dlg.TestID("settle-line-D1-" + m).Text("Uang / kredit").Click()
	san_e2e.Expect(dlg.TestID("settle-money-form")).ToBeVisible()
	retShot(p, "ret3-settle-money-desktop")
	dlg.Role("button", "Batal").Click()

	// Phone: one status button, cards, the round +, and the phone screens.
	ph := s.OwnerPage(t, Phone())
	ph.Goto("/supplier-returns")
	san_e2e.Expect(ph.TestID("quick-filter-button")).ToContainText("Perlu tindakan")
	san_e2e.Expect(ph.TestID("page-fab")).ToBeVisible()
	san_e2e.Expect(ph.TestID("data-card").Filter(late.GetReturnNo())).ToContainText("Dikirim · 17 hari")
	NoSideScroll(t, ph)
	retShot(ph, "ret4-list-phone")
	ph.Goto("/supplier-returns/" + late.GetId())
	ph.Role("button", "Selesaikan").First().Click()
	san_e2e.Expect(ph.TestID("settle-dialog")).ToBeVisible()
	retShot(ph, "ret3-settle-phone")
	ph.Press("Escape")
	ph.Goto("/supplier-returns/new?batches=" + lot.GetId())
	san_e2e.Expect(ph.TestID("return-form")).ToContainText(pr.GetName())
	NoSideScroll(t, ph)
	retShot(ph, "ret2-form-phone")
}
