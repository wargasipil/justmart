package purchasing_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/model"
	purchasing "github.com/justmart/backend/internal/service/purchasing"
)

// An order is done (CLOSED, "Selesai") when every line is in -- received, or
// sent back on a return -- and nothing is owed (paid + returned >= ordered),
// whichever event comes last (settle.go, v2.0.1).

func (e *poEnv) pay(t *testing.T, poID string, amount int64) {
	t.Helper()
	_, err := e.payments.PayPurchase(e.ctx, connect.NewRequest(&purchasingifacev1.PayPurchaseRequest{
		PurchaseOrderId: poID, Amount: amount,
	}))
	require.NoError(t, err)
}

func (e *poEnv) receiveQty(t *testing.T, poID, poItemID string, qty int32, batchNo string) string {
	t.Helper()
	return e.receiveFull(t, poID, poItemID, qty, batchNo)
}

func requireStatus(t *testing.T, e *poEnv, poID string, want purchasingifacev1.POStatus) *purchasingifacev1.PurchaseOrder {
	t.Helper()
	got := e.getPO(t, poID)
	require.Equal(t, want, got.Status)
	return got
}

// acceptance: RESTOCK-37
func TestSettle_PaidInFullThenReceivedCloses(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup := e.seedSupplier(t, "S-SET-1", "Acme")
	prod := e.seedProduct(t, "SET-1", "Paracetamol", 500)
	po := e.createPO(t, sup, prod, 10, 500) // ordered_total 5000
	e.sendPO(t, po.Id)

	e.pay(t, po.Id, 5000)
	requireStatus(t, e, po.Id, purchasingifacev1.POStatus_PO_STATUS_SENT) // paid, nothing in yet

	e.receiveQty(t, po.Id, po.Items[0].Id, 10, "B-1")
	got := requireStatus(t, e, po.Id, purchasingifacev1.POStatus_PO_STATUS_CLOSED)
	require.NotZero(t, got.ClosedAt)
	require.Equal(t, int64(0), got.Outstanding)
}

// acceptance: RESTOCK-38
func TestSettle_PaidThenTwoDeliveriesClosesOnlyAfterTheLast(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup := e.seedSupplier(t, "S-SET-2", "Acme")
	prod := e.seedProduct(t, "SET-2", "Amoxicillin", 500)
	po := e.createPO(t, sup, prod, 10, 500)
	e.sendPO(t, po.Id)
	e.pay(t, po.Id, 5000)

	e.receiveQty(t, po.Id, po.Items[0].Id, 4, "B-1")
	got := requireStatus(t, e, po.Id, purchasingifacev1.POStatus_PO_STATUS_PARTIALLY_RECEIVED) // partial receipt stays open
	require.Zero(t, got.ClosedAt)

	e.receiveQty(t, po.Id, po.Items[0].Id, 6, "B-2")
	requireStatus(t, e, po.Id, purchasingifacev1.POStatus_PO_STATUS_CLOSED)
}

// acceptance: RESTOCK-39
func TestSettle_ReceivedThenPaidCloses(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup := e.seedSupplier(t, "S-SET-3", "Acme")
	prod := e.seedProduct(t, "SET-3", "Vitamin C", 500)
	po := e.createPO(t, sup, prod, 10, 500)
	e.sendPO(t, po.Id)
	e.receiveQty(t, po.Id, po.Items[0].Id, 10, "B-1")
	requireStatus(t, e, po.Id, purchasingifacev1.POStatus_PO_STATUS_RECEIVED)

	e.pay(t, po.Id, 2000)
	requireStatus(t, e, po.Id, purchasingifacev1.POStatus_PO_STATUS_RECEIVED) // still owed 3000
	e.pay(t, po.Id, 3000)
	requireStatus(t, e, po.Id, purchasingifacev1.POStatus_PO_STATUS_CLOSED)
}

// acceptance: RESTOCK-40
func TestSettle_PartialReturnThenPayTheRestCloses(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup := e.seedSupplier(t, "S-SET-4", "Acme")
	prod := e.seedProduct(t, "SET-4", "Ibuprofen", 500)
	po := e.createPO(t, sup, prod, 10, 500) // 5000
	e.sendPO(t, po.Id)
	rcpt := e.receiveQty(t, po.Id, po.Items[0].Id, 10, "B-1")
	itemID, _ := e.receiptItem(t, rcpt)

	_, err := e.doReturn(po.Id, itemID, 4, "rusak") // 2000 back, 3000 owed
	require.NoError(t, err)
	requireStatus(t, e, po.Id, purchasingifacev1.POStatus_PO_STATUS_PARTIALLY_RECEIVED)

	e.pay(t, po.Id, 3000)
	got := requireStatus(t, e, po.Id, purchasingifacev1.POStatus_PO_STATUS_CLOSED)
	require.Equal(t, int64(0), got.Outstanding)
}

// acceptance: RESTOCK-41
func TestSettle_ReturnThatLeavesNothingOwedCloses(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup := e.seedSupplier(t, "S-SET-5", "Acme")
	prod := e.seedProduct(t, "SET-5", "Antasida", 500)
	po := e.createPO(t, sup, prod, 10, 500) // 5000
	e.sendPO(t, po.Id)
	e.pay(t, po.Id, 3000) // paid ahead for the 6 the shop keeps
	rcpt := e.receiveQty(t, po.Id, po.Items[0].Id, 10, "B-1")
	requireStatus(t, e, po.Id, purchasingifacev1.POStatus_PO_STATUS_RECEIVED) // 2000 still owed
	itemID, _ := e.receiptItem(t, rcpt)

	_, err := e.doReturn(po.Id, itemID, 4, "rusak") // 2000 back: 3000 + 2000 = 5000
	require.NoError(t, err)
	requireStatus(t, e, po.Id, purchasingifacev1.POStatus_PO_STATUS_CLOSED)

	// A return of everything puts the order back to SENT (a delivery may
	// still come), so it stays open even with nothing owed.
	po2 := e.createPO(t, sup, prod, 2, 500)
	e.sendPO(t, po2.Id)
	rcpt2 := e.receiveQty(t, po2.Id, po2.Items[0].Id, 2, "B-2")
	item2, _ := e.receiptItem(t, rcpt2)
	_, err = e.doReturn(po2.Id, item2, 2, "salah kirim")
	require.NoError(t, err)
	requireStatus(t, e, po2.Id, purchasingifacev1.POStatus_PO_STATUS_SENT)
}

// acceptance: RESTOCK-42
func TestCloseSettledOrders_BootRepair(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup := e.seedSupplier(t, "S-SET-6", "Acme")
	prod := e.seedProduct(t, "SET-6", "Cetirizine", 500)
	ctx := e.ctx

	// Stuck the way an older build left it: paid ahead, received, still RECEIVED.
	stuck := e.createPO(t, sup, prod, 10, 500)
	e.sendPO(t, stuck.Id)
	e.pay(t, stuck.Id, 5000)
	e.receiveQty(t, stuck.Id, stuck.Items[0].Id, 10, "B-1")
	payAt := time.Now().Add(-48 * time.Hour).Truncate(time.Second)
	rcvAt := time.Now().Add(-24 * time.Hour).Truncate(time.Second)
	require.NoError(t, e.db.Model(&model.SupplierPayment{}).Where("purchase_order_id = ?", stuck.Id).Update("created_at", payAt).Error)
	require.NoError(t, e.db.Model(&model.PurchaseReceipt{}).Where("purchase_order_id = ?", stuck.Id).Update("created_at", rcvAt).Error)

	// Stuck with a return: settled, but a return left it "Sebagian diterima".
	ret := e.createPO(t, sup, prod, 10, 500)
	e.sendPO(t, ret.Id)
	rcpt := e.receiveQty(t, ret.Id, ret.Items[0].Id, 10, "B-2")
	itemID, _ := e.receiptItem(t, rcpt)
	_, err := e.doReturn(ret.Id, itemID, 4, "rusak")
	require.NoError(t, err)
	e.pay(t, ret.Id, 3000)

	// Undo what this build did at the time, so both look as v2.0.0 left them.
	require.NoError(t, e.db.Model(&model.PurchaseOrder{}).Where("id = ?", stuck.Id).
		Updates(map[string]any{"status": "RECEIVED", "closed_at": nil}).Error)
	require.NoError(t, e.db.Model(&model.PurchaseOrder{}).Where("id = ?", ret.Id).
		Updates(map[string]any{"status": "PARTIALLY_RECEIVED", "closed_at": nil}).Error)

	// Partly paid: stays open.
	owed := e.createPO(t, sup, prod, 10, 500)
	e.sendPO(t, owed.Id)
	e.receiveQty(t, owed.Id, owed.Items[0].Id, 10, "B-3")
	e.pay(t, owed.Id, 1000)

	// Voided, with money columns that would otherwise qualify: untouched.
	voided := e.createPO(t, sup, prod, 1, 500)
	_, err = e.pos.VoidPurchaseOrder(ctx, connect.NewRequest(&purchasingifacev1.VoidPurchaseOrderRequest{Id: voided.Id}))
	require.NoError(t, err)
	require.NoError(t, e.db.Model(&model.PurchaseOrder{}).Where("id = ?", voided.Id).Update("paid_amount", 500).Error)

	n, err := purchasing.CloseSettledOrders(ctx, e.db)
	require.NoError(t, err)
	require.Equal(t, 2, n)

	got := requireStatus(t, e, stuck.Id, purchasingifacev1.POStatus_PO_STATUS_CLOSED)
	require.Equal(t, rcvAt.Unix(), got.ClosedAt, "closed_at = the last receipt/payment/return")
	requireStatus(t, e, ret.Id, purchasingifacev1.POStatus_PO_STATUS_CLOSED)
	requireStatus(t, e, owed.Id, purchasingifacev1.POStatus_PO_STATUS_RECEIVED)
	requireStatus(t, e, voided.Id, purchasingifacev1.POStatus_PO_STATUS_VOIDED)

	// The stuck orders no longer need action.
	list, err := e.pos.ListPurchaseOrders(ctx, connect.NewRequest(&purchasingifacev1.ListPurchaseOrdersRequest{NeedsAction: true, Limit: 100}))
	require.NoError(t, err)
	for _, o := range list.Msg.Orders {
		require.NotEqual(t, stuck.Id, o.Id)
		require.NotEqual(t, ret.Id, o.Id)
	}

	// A second run changes nothing.
	n, err = purchasing.CloseSettledOrders(ctx, e.db)
	require.NoError(t, err)
	require.Equal(t, 0, n)
	require.Equal(t, rcvAt.Unix(), e.getPO(t, stuck.Id).ClosedAt)
}
