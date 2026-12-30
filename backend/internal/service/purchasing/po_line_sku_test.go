package purchasing_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
)

// Every answer that carries an order carries each line's SKU and name, not
// only List / Get: the phone app reads the order Create / Update / Send /
// Void / Close hand back and matches a scanned barcode against the line's SKU
// (card JMF14-S, San 3a).
//
// acceptance: RESTOCK-52
func TestPurchaseOrderAnswers_CarryLineSku(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	supID := e.seedSupplier(t, "SUP-SKU", "Sku supplier")
	prodID := e.seedProduct(t, "po-line-sku", "Sku product", 1000)
	line := func(it *purchasingifacev1.PurchaseOrderItem, rpc string) {
		t.Helper()
		require.Equal(t, "po-line-sku", it.ProductSku, rpc)
		require.Equal(t, "Sku product", it.ProductName, rpc)
	}

	// Create.
	po := e.createPO(t, supID, prodID, 4, 500)
	line(po.Items[0], "CreatePurchaseOrder")

	// Update (a DRAFT's lines replaced).
	upd, err := e.editLines(po.Id, prodID, 6, 500)
	require.NoError(t, err)
	line(upd.Items[0], "UpdatePurchaseOrder")

	// Send.
	sent, err := e.pos.SendPurchaseOrder(e.ctx, connect.NewRequest(&purchasingifacev1.SendPurchaseOrderRequest{Id: po.Id}))
	require.NoError(t, err)
	line(sent.Msg.Order.Items[0], "SendPurchaseOrder")

	// Get + List (already filled; pinned so the rule covers every answer).
	got := e.getPO(t, po.Id)
	line(got.Items[0], "GetPurchaseOrder")
	list, err := e.pos.ListPurchaseOrders(e.ctx, connect.NewRequest(&purchasingifacev1.ListPurchaseOrdersRequest{}))
	require.NoError(t, err)
	require.NotEmpty(t, list.Msg.Orders)
	line(list.Msg.Orders[0].Items[0], "ListPurchaseOrders")

	// Close with part of it received (Tutup PO).
	e.receiveQty(t, po.Id, sent.Msg.Order.Items[0].Id, 2, "SKU-1")
	closed, err := e.closePO(po.Id, "pemasok kosong")
	require.NoError(t, err)
	line(closed.Items[0], "ClosePurchaseOrder")

	// Void (another draft).
	other := e.createPO(t, supID, prodID, 1, 500)
	voided, err := e.pos.VoidPurchaseOrder(e.ctx, connect.NewRequest(&purchasingifacev1.VoidPurchaseOrderRequest{Id: other.Id}))
	require.NoError(t, err)
	line(voided.Msg.Order.Items[0], "VoidPurchaseOrder")
}
