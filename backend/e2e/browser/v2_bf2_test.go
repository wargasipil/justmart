package browser

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	purchasingv1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	userv1 "github.com/justmart/backend/gen/user_iface/v1"
)

// card BF2 (v2.1.1): Tutup PO, the order discount in lot cost, price
// agreements with future dates, sign-out on deactivation / a new password.

func bf2Shot(p *san_e2e.Page, name string) { stinShot(p, "bf2-"+name) }

// bf2PO creates and sends a restock order; returns it.
func bf2PO(t *testing.T, s *Shop, req *purchasingv1.CreatePurchaseOrderRequest) *purchasingv1.PurchaseOrder {
	t.Helper()
	ctx := context.Background()
	o := rpc(s.As.POs.CreatePurchaseOrder(ctx, connect.NewRequest(req))).Must(t, "CreatePurchaseOrder").GetOrder()
	rpc(s.As.POs.SendPurchaseOrder(ctx, connect.NewRequest(&purchasingv1.SendPurchaseOrderRequest{Id: o.GetId()}))).Must(t, "SendPurchaseOrder")
	return o
}

func bf2Order(t *testing.T, s *Shop, id string) *purchasingv1.PurchaseOrder {
	t.Helper()
	return rpc(s.As.POs.GetPurchaseOrder(context.Background(), connect.NewRequest(&purchasingv1.GetPurchaseOrderRequest{Id: id}))).
		Must(t, "GetPurchaseOrder").GetOrder()
}

// A partly received order the supplier will not finish: Tutup PO asks a
// reason, shows the bill it becomes, closes it; the line says what will not
// come and Riwayat records it.
//
// acceptance: RESTOCK-50
func TestV2BF2_TutupPO(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	ctx := context.Background()
	sup := s.Supplier(t, "TP"+m, "PBF Tutup "+m)
	a := s.Product(t, "TPA-"+m, "Kapsul A "+m, "pcs", 9000)
	b := s.Product(t, "TPB-"+m, "Kapsul B "+m, "pcs", 9000)
	o := bf2PO(t, s, &purchasingv1.CreatePurchaseOrderRequest{
		SupplierId: sup.GetId(),
		Items: []*purchasingv1.PurchaseOrderItemInput{
			{ProductId: a.GetId(), OrderedQty: 10, PackCostPrice: 5000}, // 50 000
			{ProductId: b.GetId(), OrderedQty: 10, PackCostPrice: 3000}, // 30 000
		},
	})
	var lineA string
	for _, it := range o.GetItems() {
		if it.GetProductId() == a.GetId() {
			lineA = it.GetId()
		}
	}
	rpc(s.As.Receipts.CreateReceipt(ctx, connect.NewRequest(&purchasingv1.CreateReceiptRequest{
		PurchaseOrderId: o.GetId(),
		Lines:           []*purchasingv1.ReceiveLineInput{{PurchaseOrderItemId: lineA, Qty: 6, BatchNumber: "TP-" + m, ExpiryDate: "2099-12-31"}},
	}))).Must(t, "CreateReceipt")

	p := s.OwnerPage(t)
	p.Goto("/purchasing/" + o.GetId())
	head := p.TestID("detail-header")
	san_e2e.Expect(head).ToContainText("Sebagian")
	head.Role("button", "Aksi lain").Click()
	p.Role("menuitem", "Tutup PO").Click()

	dlg := p.TestID("close-po-dialog")
	san_e2e.Expect(dlg).ToBeVisible()
	// Not coming: 4 of A and all 10 of B; the bill 80 000 -> 30 000.
	san_e2e.Expect(dlg.TestID("close-po-lines")).ToContainText(a.GetName())
	san_e2e.Expect(dlg.TestID("close-po-lines")).ToContainText(b.GetName())
	san_e2e.Expect(dlg.TestID("close-po-bill")).ToContainText(dashMoney(80000))
	san_e2e.Expect(dlg.TestID("close-po-bill")).ToContainText(dashMoney(30000))
	// A reason is required.
	dlg.Role("button", "Tutup PO").Click()
	san_e2e.Expect(dlg.Text("/Isi alasannya dulu/").First()).ToBeVisible()
	dlg.TestID("close-reason").Fill("Pemasok kehabisan stok")
	time.Sleep(300 * time.Millisecond)
	bf2Shot(p, "tutup-po-dialog-1280")
	dlg.Role("button", "Tutup PO").Click()
	san_e2e.Expect(dlg).ToBeHidden()
	san_e2e.Expect(p.Text("/ditutup$/").First()).ToBeVisible()

	// Received in full now, still owed: Diterima; each line says what will
	// not come; the reason shows with the order's facts.
	san_e2e.Expect(head).ToContainText("Diterima")
	san_e2e.Expect(p.TestID("po-line-short").First()).ToBeVisible()
	san_e2e.Expect(p.Text("/Pemasok kehabisan stok/").First()).ToBeVisible()
	time.Sleep(400 * time.Millisecond)
	bf2Shot(p, "tutup-po-after-1280")

	got := bf2Order(t, s, o.GetId())
	if got.GetStatus() != purchasingv1.POStatus_PO_STATUS_RECEIVED || got.GetOrderedTotal() != 30000 || got.GetOutstanding() != 30000 {
		t.Fatalf("after Tutup PO: status %v total %d outstanding %d", got.GetStatus(), got.GetOrderedTotal(), got.GetOutstanding())
	}

	// Riwayat names it.
	p.Goto("/purchasing/" + o.GetId() + "?tab=riwayat")
	san_e2e.Expect(p.TestID("history-table")).ToContainText("PO ditutup (Tutup PO)")
	san_e2e.Expect(p.TestID("history-table")).ToContainText("Pemasok kehabisan stok")

	// Paying the 30 000 finishes it.
	rpc(s.As.Payments.PayPurchase(ctx, connect.NewRequest(&purchasingv1.PayPurchaseRequest{PurchaseOrderId: o.GetId(), Amount: 30000}))).Must(t, "PayPurchase")
	if st := bf2Order(t, s, o.GetId()).GetStatus(); st != purchasingv1.POStatus_PO_STATUS_CLOSED {
		t.Fatalf("after paying: %v", st)
	}

	ph := s.OwnerPage(t, Phone())
	ph.Goto("/purchasing/" + o.GetId())
	san_e2e.Expect(ph.TestID("po-line-short").First()).ToBeVisible()
	NoSideScroll(t, ph)
	time.Sleep(400 * time.Millisecond)
	bf2Shot(ph, "tutup-po-after-390")
}

// The order discount reaches the cost of the lots a delivery makes.
//
// acceptance: RESTOCK-51
func TestV2BF2_OrderDiscountInLotCost(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	sup := s.Supplier(t, "CD"+m, "PBF Diskon "+m)
	a := s.Product(t, "CDA-"+m, "Sirup A "+m, "pcs", 9000)
	b := s.Product(t, "CDB-"+m, "Sirup B "+m, "pcs", 9000)
	o := bf2PO(t, s, &purchasingv1.CreatePurchaseOrderRequest{
		SupplierId: sup.GetId(), CartDiscount: 10000,
		Items: []*purchasingv1.PurchaseOrderItemInput{
			{ProductId: a.GetId(), OrderedQty: 10, PackCostPrice: 6000}, // 60 000 -> share 6 000
			{ProductId: b.GetId(), OrderedQty: 10, PackCostPrice: 4000}, // 40 000 -> share 4 000
		},
	})

	p := s.OwnerPage(t)
	p.Goto("/purchasing/" + o.GetId())
	p.Role("button", "Terima barang").First().Click()
	dlg := p.TestID("receive-dialog")
	san_e2e.Expect(dlg).ToBeVisible()
	dashReceiveLine(dlg, a.GetName(), "10", "CDA-"+m)
	dashReceiveLine(dlg, b.GetName(), "10", "CDB-"+m)
	dlg.Role("button", "/^Terima 20/").Click()
	san_e2e.Expect(dlg).ToBeHidden()

	lots := rpc(s.As.Batches.ListBatches(context.Background(), connect.NewRequest(&inventoryv1.ListBatchesRequest{Limit: 100}))).
		Must(t, "ListBatches").GetBatches()
	want := map[string]int64{"CDA-" + m: 5400, "CDB-" + m: 3600}
	for _, l := range lots {
		if w, ok := want[l.GetBatchNumber()]; ok {
			if l.GetCostPrice() != w {
				t.Fatalf("lot %s cost %d, want %d (the order discount in the cost)", l.GetBatchNumber(), l.GetCostPrice(), w)
			}
			delete(want, l.GetBatchNumber())
		}
	}
	if len(want) != 0 {
		t.Fatalf("lots not found: %v", want)
	}
	// The product's Batch tab shows the cost after the discount.
	p.Goto("/products/" + a.GetId() + "?tab=batches")
	san_e2e.Expect(p.Text("CDA-" + m).First()).ToBeVisible()
	time.Sleep(400 * time.Millisecond)
	bf2Shot(p, "lot-cost-1280")
}

// Next year's price entered early: a second active agreement for the same
// supplier, product and unit is allowed when the dates do not overlap, and
// shows under Akan datang; an overlapping one is refused in the form.
//
// acceptance: AGREE-27
func TestV2BF2_AgreementWithFutureDates(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	ctx := context.Background()
	sup := s.Supplier(t, "FA"+m[len(m)-4:], "PT Harga Depan "+m)
	prod := s.Product(t, "FA"+m, "Teh Botol "+m, "pcs", 5000, Unit("krat", 24, 110000))
	var krat string
	for _, u := range prod.GetUnits() {
		if u.GetName() == "krat" {
			krat = u.GetId()
		}
	}
	day := func(n int) string { return time.Now().AddDate(0, 0, n).Format("2006-01-02") }
	rpc(s.As.Agreements.CreatePriceAgreement(ctx, connect.NewRequest(&inventoryv1.CreatePriceAgreementRequest{
		SupplierId: sup.GetId(), ProductId: prod.GetId(), ProductUnitId: krat, Price: 100000, ValidFrom: day(-30), ValidUntil: day(30),
	}))).Must(t, "current agreement")
	rpc(s.As.Agreements.CreatePriceAgreement(ctx, connect.NewRequest(&inventoryv1.CreatePriceAgreementRequest{
		SupplierId: sup.GetId(), ProductId: prod.GetId(), ProductUnitId: krat, Price: 108000, ValidFrom: day(31),
	}))).Must(t, "next agreement (no overlap)")
	_, err := s.As.Agreements.CreatePriceAgreement(ctx, connect.NewRequest(&inventoryv1.CreatePriceAgreementRequest{
		SupplierId: sup.GetId(), ProductId: prod.GetId(), ProductUnitId: krat, Price: 99000, ValidFrom: day(10),
	}))
	if connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("overlapping agreement: %v", err)
	}

	p := s.OwnerPage(t)
	p.Goto("/inventory/price-agreements")
	p.TestID("quick-upcoming").Click()
	san_e2e.Expect(p.Role("row", "").Filter(prod.GetName()).First()).ToBeVisible()

	// The form refuses an overlap (from today, open-ended) on the line, with
	// the dates it collides with.
	p.Goto("/inventory/price-agreements/new?supplier=" + sup.GetId())
	san_e2e.Expect(p.TestID("agr-supplier-chosen")).ToContainText(sup.GetName())
	p.Label("Cari produk (nama / SKU) untuk ditambahkan").Fill(prod.GetSku())
	p.Role("button", "/^Teh Botol "+m+"/").Click()
	san_e2e.Expect(p.TestID("agr-line-1")).ToContainText(prod.GetName())
	choose(p.TestID("agr-line-1-unit"), "/^krat/")
	san_e2e.Expect(p.TestID("agr-line-1-conflict")).ToContainText("tanggalnya bertumpuk")
	time.Sleep(300 * time.Millisecond)
	bf2Shot(p, "agreement-overlap-1280")
}

// Deactivating a user or setting their password signs out their open pages
// at once, with a message saying why.
//
// acceptance: PROF-12
func TestV2BF2_SignedOutAfterDeactivationOrNewPassword(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	ctx := context.Background()

	k := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir Nonaktif")
	kp := s.Page(t, s.Login(t, k.Email, k.Password), s.MainWarehouse)
	kp.Goto("/orders")
	san_e2e.Expect(kp.TestID("page")).ToBeVisible()
	time.Sleep(1100 * time.Millisecond) // the cut-off is in whole seconds
	rpc(s.As.Users.SetUserActive(ctx, connect.NewRequest(&userv1.SetUserActiveRequest{UserId: k.ID, Active: false}))).Must(t, "SetUserActive")
	kp.Goto("/customers")
	kp.ExpectURL(`/login`)
	san_e2e.Expect(kp.Text("/Akun Anda dinonaktifkan oleh pemilik toko/").First()).ToBeVisible()
	time.Sleep(300 * time.Millisecond)
	bf2Shot(kp, "signed-out-deactivated-1280")

	c := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir Sandi Baru")
	cp := s.Page(t, s.Login(t, c.Email, c.Password), s.MainWarehouse, Phone())
	cp.Goto("/orders")
	san_e2e.Expect(cp.TestID("page")).ToBeVisible()
	time.Sleep(1100 * time.Millisecond)
	rpc(s.As.Users.ChangePassword(ctx, connect.NewRequest(&userv1.ChangePasswordRequest{UserId: c.ID, NewPassword: "Ganti2026x"}))).Must(t, "ChangePassword")
	cp.Goto("/customers")
	cp.ExpectURL(`/login`)
	san_e2e.Expect(cp.Text("/Kata sandi akun ini baru saja diganti/").First()).ToBeVisible()
	time.Sleep(300 * time.Millisecond)
	bf2Shot(cp, "signed-out-password-390")
	// The new password works.
	s.Login(t, c.Email, "Ganti2026x")
}
