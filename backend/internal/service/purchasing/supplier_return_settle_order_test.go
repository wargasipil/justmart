package purchasing_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/purchasing_iface/v1"
)

// A supplier return and the v2.0.1 rule "an order is done when every line is
// in and nothing is owed" (settle.go): Potong tagihan finishes the order it
// lowers, and a supplier return never counts as goods that arrived.

// acceptance: RET-25
func TestSupplierReturn_FollowsTheOrderDoneRule(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)

	// Potong tagihan on a received order owing exactly the settled amount
	// closes it.
	sup, prod, poID, _, lot := e.poLot(t, "ODR", 10, 500) // ordered 5000, received 10
	e.pay(t, poID, 3000)
	requireStatus(t, e, poID, pb.POStatus_PO_STATUS_RECEIVED) // owes 2000
	r := e.send(t, e.prepare(t, line(lot, 4)).Id)             // worth 2000
	_, err := e.settle(&pb.SettleSupplierReturnRequest{Id: r.Id, MoneyForm: pb.ReturnMoneyForm_RETURN_MONEY_FORM_BILL,
		PurchaseOrderId: poID, Lines: []*pb.SettleLineInput{money(r.Items[0].Id, 2000)}})
	require.NoError(t, err)
	got := requireStatus(t, e, poID, pb.POStatus_PO_STATUS_CLOSED)
	require.NotZero(t, got.ClosedAt)
	require.Zero(t, got.Outstanding)

	// A partly received order: goods set aside and sent back on a supplier
	// return (linked to its receipt line) are not goods that arrived, so
	// paying the order in full leaves it waiting for the rest.
	po := e.createPO(t, sup, prod, 10, 500)
	e.sendPO(t, po.Id)
	rc := e.receiveQty(t, po.Id, po.Items[0].Id, 6, "LOT-ODR-2")
	riID, lot2 := e.receiptItem(t, rc)
	in := line(lot2, 4)
	in.PurchaseReceiptItemId = riID
	e.send(t, e.prepare(t, in).Id)
	e.pay(t, po.Id, 5000)
	requireStatus(t, e, po.Id, pb.POStatus_PO_STATUS_PARTIALLY_RECEIVED)

	// The rest arrives: now every line is in and nothing is owed.
	e.receiveQty(t, po.Id, po.Items[0].Id, 4, "LOT-ODR-3")
	requireStatus(t, e, po.Id, pb.POStatus_PO_STATUS_CLOSED)
}
