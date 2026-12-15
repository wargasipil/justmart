package purchasing_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
)

// The order's page reads one order: it carries the same display fields the
// list does (each line's product name + SKU, the warehouse name, the newest
// receipt's day and invoice), so the page needs no second lookup.
//
// acceptance: RESTOCK-23
func TestGetPurchaseOrder_DisplayFields(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	supID := e.seedSupplier(t, "SUP-GPD", "Display supplier")
	prodID := e.seedProduct(t, "gpd-sku", "Display product", 1000)
	po := e.createPO(t, supID, prodID, 4, 500)
	e.sendPO(t, po.Id)
	_, err := e.receipts.CreateReceipt(e.ctx, connect.NewRequest(&purchasingifacev1.CreateReceiptRequest{
		PurchaseOrderId: po.Id,
		InvoiceNo:       "FK-77",
		Lines: []*purchasingifacev1.ReceiveLineInput{
			{PurchaseOrderItemId: po.Items[0].Id, Qty: 4, ExpiryDate: "2099-12-31", BatchNumber: "GPD-1"},
		},
	}))
	require.NoError(t, err)

	resp, err := e.pos.GetPurchaseOrder(e.ctx, connect.NewRequest(&purchasingifacev1.GetPurchaseOrderRequest{Id: po.Id}))
	require.NoError(t, err)
	got := resp.Msg.Order
	require.Equal(t, "Display product", got.Items[0].ProductName)
	require.Equal(t, "gpd-sku", got.Items[0].ProductSku)
	require.NotEmpty(t, got.WarehouseName)
	require.NotZero(t, got.ReceivedAt)
	require.Equal(t, "FK-77", got.InvoiceNo, "an order without its own invoice shows the delivery's")
}
