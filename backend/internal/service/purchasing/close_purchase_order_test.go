package purchasing_test

import (
	"encoding/json"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/history"
)

// Tutup PO (card BF2, v2.1.1): a partly received order is closed with what
// came in; the bill becomes what was received.

func (e *poEnv) closePO(id, reason string) (*purchasingifacev1.PurchaseOrder, error) {
	resp, err := e.pos.ClosePurchaseOrder(e.ctx, connect.NewRequest(&purchasingifacev1.ClosePurchaseOrderRequest{Id: id, Reason: reason}))
	if err != nil {
		return nil, err
	}
	return resp.Msg.Order, nil
}

// acceptance: RESTOCK-44
func TestClosePurchaseOrder_BillBecomesWhatCameIn(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup := e.seedSupplier(t, "SUP-TP", "PBF Tutup")
	prod := e.seedProduct(t, "tp-sku", "Kapsul TP", 2000)
	po := e.createPO(t, sup, prod, 10, 1000) // ordered_total 10 000
	e.sendPO(t, po.Id)
	e.receiveQty(t, po.Id, po.Items[0].Id, 6, "TP-1")
	requireStatus(t, e, po.Id, purchasingifacev1.POStatus_PO_STATUS_PARTIALLY_RECEIVED)

	got, err := e.closePO(po.Id, "  pemasok kehabisan stok  ")
	require.NoError(t, err)
	require.Equal(t, purchasingifacev1.POStatus_PO_STATUS_RECEIVED, got.Status, "nothing more expected, money still owed")
	require.Equal(t, int64(6000), got.OrderedTotal)
	require.Equal(t, int64(6000), got.Outstanding)
	require.Equal(t, int32(10), got.Items[0].OrderedQty, "what was ordered stays")
	require.Equal(t, int32(4), got.Items[0].ShortQty)
	require.Equal(t, "pemasok kehabisan stok", got.ShortCloseReason)
	require.NotZero(t, got.ShortClosedAt)

	// Riwayat names the reason, the cut line and the bill before / after.
	var ev history.Event
	require.NoError(t, e.db.Where("doc_id = ? AND action = ?", po.Id, "po.short_closed").First(&ev).Error)
	var d map[string]any
	require.NoError(t, json.Unmarshal([]byte(ev.Detail), &d))
	require.Equal(t, "pemasok kehabisan stok", d["reason"])
	require.EqualValues(t, 10000, d["old_total"])
	require.EqualValues(t, 6000, d["total"])
	lines := d["lines"].([]any)
	require.Len(t, lines, 1)
	require.Equal(t, "Kapsul TP", lines[0].(map[string]any)["product"])
	require.EqualValues(t, 4, lines[0].(map[string]any)["qty"])

	// No longer on order for the products page.
	var onOrder int64
	require.NoError(t, e.db.Raw("SELECT COALESCE(SUM(ordered_qty - short_qty - received_qty), 0) FROM purchase_order_items WHERE purchase_order_id = ?", po.Id).Scan(&onOrder).Error)
	require.Zero(t, onOrder)

	// Paying what is left finishes it (the v2.0.1 rule).
	e.pay(t, po.Id, 6000)
	requireStatus(t, e, po.Id, purchasingifacev1.POStatus_PO_STATUS_CLOSED)
}

// acceptance: RESTOCK-44
func TestClosePurchaseOrder_PaidAheadClosesAtOnceWithCredit(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup := e.seedSupplier(t, "SUP-TP2", "PBF Tutup 2")
	prod := e.seedProduct(t, "tp2-sku", "Kapsul TP2", 2000)
	po := e.createPO(t, sup, prod, 10, 1000)
	e.sendPO(t, po.Id)
	e.pay(t, po.Id, 8000) // paid ahead
	e.receiveQty(t, po.Id, po.Items[0].Id, 6, "TP2-1")

	got, err := e.closePO(po.Id, "sisa tidak dikirim")
	require.NoError(t, err)
	require.Equal(t, purchasingifacev1.POStatus_PO_STATUS_CLOSED, got.Status)
	require.Equal(t, int64(6000), got.OrderedTotal)
	require.Equal(t, int64(-2000), got.Outstanding, "the 2 000 paid beyond the bill shows as the supplier's credit")
}

// A cart discount and PPN scale with the bill: 2 lines, the second not
// delivered at all.
// acceptance: RESTOCK-44
func TestClosePurchaseOrder_DiscountAndPPNFollowTheBill(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup := e.seedSupplier(t, "SUP-TP3", "PBF Tutup 3")
	a := e.seedProduct(t, "tp3-a", "Produk A", 2000)
	b := e.seedProduct(t, "tp3-b", "Produk B", 2000)
	resp, err := e.pos.CreatePurchaseOrder(e.ctx, connect.NewRequest(&purchasingifacev1.CreatePurchaseOrderRequest{
		SupplierId: sup, CartDiscount: 1000, PpnEnabled: true, PpnRate: 11,
		Items: []*purchasingifacev1.PurchaseOrderItemInput{
			{ProductId: a, OrderedQty: 10, UnitCostPrice: 600}, // 6 000
			{ProductId: b, OrderedQty: 10, UnitCostPrice: 400}, // 4 000
		},
	}))
	require.NoError(t, err)
	po := resp.Msg.Order
	e.sendPO(t, po.Id)
	var lineA string
	for _, it := range po.Items {
		if it.ProductId == a {
			lineA = it.Id
		}
	}
	e.receiveQty(t, po.Id, lineA, 10, "TP3-A")

	got, err := e.closePO(po.Id, "B tidak tersedia")
	require.NoError(t, err)
	// subtotal 6 000, discount 1 000 x 6 000 / 10 000 = 600, PPN 11% of 5 400 = 594.
	require.Equal(t, int64(6000), got.Subtotal)
	require.Equal(t, int64(600), got.CartDiscount)
	require.Equal(t, int64(594), got.PpnAmount)
	require.Equal(t, int64(5994), got.OrderedTotal)
	for _, it := range got.Items {
		if it.ProductId == b {
			require.Equal(t, int32(10), it.OrderedQty)
			require.Equal(t, int32(10), it.ShortQty)
			require.Zero(t, it.Subtotal)
		}
	}
}

// acceptance: RESTOCK-45
func TestClosePurchaseOrder_Refusals(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup := e.seedSupplier(t, "SUP-TP4", "PBF Tutup 4")
	prod := e.seedProduct(t, "tp4-sku", "Kapsul TP4", 2000)

	// A reason is required.
	po := e.createPO(t, sup, prod, 10, 1000)
	e.sendPO(t, po.Id)
	_, err := e.closePO(po.Id, "   ")
	requireCancelToken(t, err, connect.CodeInvalidArgument, "purchasing.reason_required")

	// Nothing came in yet: cancel it instead.
	_, err = e.closePO(po.Id, "tidak jadi")
	requireCancelToken(t, err, connect.CodeFailedPrecondition, "purchasing.close_nothing_received")

	// Everything came in: nothing to close.
	full := e.createPO(t, sup, prod, 5, 1000)
	e.sendPO(t, full.Id)
	e.receiveQty(t, full.Id, full.Items[0].Id, 5, "TP4-F")
	_, err = e.closePO(full.Id, "sudah lengkap")
	requireCancelToken(t, err, connect.CodeFailedPrecondition, "purchasing.not_closable")

	// After Tutup PO: no cancel of its receipts, no more delivery, no second close.
	part := e.createPO(t, sup, prod, 10, 1000)
	e.sendPO(t, part.Id)
	rcv := e.receiveQty(t, part.Id, part.Items[0].Id, 4, "TP4-P")
	_, err = e.closePO(part.Id, "sisa kosong")
	require.NoError(t, err)
	_, err = e.cancelReceipt(rcv, "salah input")
	requireCancelToken(t, err, connect.CodeFailedPrecondition, "purchasing.po_short_closed")
	receipts := e.listReceipts(t, part.Id)
	require.False(t, receipts[0].Cancellable)
	require.Equal(t, "purchasing.po_short_closed", receipts[0].CancelBlockedReason)
	_, err = e.receipts.CreateReceipt(e.ctx, connect.NewRequest(&purchasingifacev1.CreateReceiptRequest{
		PurchaseOrderId: part.Id,
		Lines:           []*purchasingifacev1.ReceiveLineInput{{PurchaseOrderItemId: part.Items[0].Id, Qty: 1, ExpiryDate: "2099-12-31"}},
	}))
	require.Error(t, err)
	_, err = e.closePO(part.Id, "lagi")
	requireCancelToken(t, err, connect.CodeFailedPrecondition, "purchasing.not_closable")
}
