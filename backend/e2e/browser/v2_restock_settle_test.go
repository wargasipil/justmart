package browser

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	purchasingv1 "github.com/justmart/backend/gen/purchasing_iface/v1"
)

// v2.0.1: a restock order paid before its goods arrive finishes as Selesai on
// its last delivery (it used to stay "Diterima" forever).

// acceptance: RESTOCK-43
func TestV2Restock_PaidAheadThenReceivedIsSelesai(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	ctx := context.Background()
	sup := s.Supplier(t, "PA"+m, "Pemasok Bayar Dulu "+m)
	a := s.Product(t, "PA-"+m, "Obat Bayar Dulu "+m, "pcs", 9000)
	name := a.GetName()

	o := rpc(s.As.POs.CreatePurchaseOrder(ctx, connect.NewRequest(&purchasingv1.CreatePurchaseOrderRequest{
		SupplierId: sup.GetId(),
		Items:      []*purchasingv1.PurchaseOrderItemInput{{ProductId: a.GetId(), OrderedQty: 10, PackCostPrice: 5000}},
	}))).Must(t, "CreatePurchaseOrder").GetOrder()
	rpc(s.As.POs.SendPurchaseOrder(ctx, connect.NewRequest(&purchasingv1.SendPurchaseOrderRequest{Id: o.GetId()}))).Must(t, "SendPurchaseOrder")
	// Paid in full before anything arrives (no Kas & bank account yet: the
	// owner pays without one).
	rpc(s.As.Payments.PayPurchase(ctx, connect.NewRequest(&purchasingv1.PayPurchaseRequest{
		PurchaseOrderId: o.GetId(), Amount: 50000,
	}))).Must(t, "PayPurchase")

	list := s.OwnerPage(t)
	list.Goto("/purchasing")
	san_e2e.Expect(list.TestID("quick-action")).ToHaveText(dashActionCount(1)) // goods still to receive

	p := s.OwnerPage(t)
	p.Goto("/purchasing/" + o.GetId())
	head := p.TestID("detail-header")
	san_e2e.Expect(head).ToContainText("Dikirim")
	san_e2e.Expect(p.TestID("step-paid")).ToHaveAttr("data-state", "todo")

	p.Role("button", "Terima barang").First().Click()
	dlg := p.TestID("receive-dialog")
	san_e2e.Expect(dlg).ToBeVisible()
	dashReceiveLine(dlg, name, "10", "LP-"+m)
	dlg.Role("button", "/^Terima 10/").Click()
	san_e2e.Expect(dlg).ToBeHidden()

	// The last delivery finishes it: Selesai, every step of the track done.
	san_e2e.Expect(head).ToContainText("Selesai")
	for _, k := range []string{"draft", "sent", "received", "paid", "closed"} {
		san_e2e.Expect(p.TestID("step-"+k)).ToHaveAttr("data-state", "done")
	}
	stinShot(p, "restock43-selesai-desktop")

	// Nothing left to act on.
	list.Goto("/purchasing")
	san_e2e.Expect(list.TestID("quick-action")).ToHaveText(dashActionCount(0))

	ph := s.OwnerPage(t, Phone())
	ph.Goto("/purchasing/" + o.GetId())
	san_e2e.Expect(ph.TestID("detail-header")).ToContainText("Selesai")
	NoSideScroll(t, ph)
	stinShot(ph, "restock43-selesai-phone")
}
