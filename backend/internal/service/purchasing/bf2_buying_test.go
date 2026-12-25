package purchasing_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/model"
	productsvc "github.com/justmart/backend/internal/service/product"
)

// card BF2 (v2.1.1): buying fixes the UM3 manual pass found.

// A Draf order is not sent yet: nothing can be paid on it.
// acceptance: RESTOCK-47
func TestPayPurchase_RefusesADraft(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup := e.seedSupplier(t, "SUP-DR", "PBF Draf")
	prod := e.seedProduct(t, "dr-sku", "Kapsul DR", 2000)
	po := e.createPO(t, sup, prod, 5, 1000)

	_, err := e.payments.PayPurchase(e.ctx, connect.NewRequest(&purchasingifacev1.PayPurchaseRequest{PurchaseOrderId: po.Id, Amount: 1000}))
	requireCancelToken(t, err, connect.CodeFailedPrecondition, "purchasing.po_draft")
	require.Equal(t, int64(0), e.getPO(t, po.Id).PaidAmount)

	// Sent, it can be paid ahead of delivery as before.
	e.sendPO(t, po.Id)
	e.pay(t, po.Id, 1000)
	require.Equal(t, int64(1000), e.getPO(t, po.Id).PaidAmount)
}

// Batal on a supplier return needs a reason (docs/purchasing.md).
// acceptance: RET-41
func TestCancelSupplierReturn_ReasonRequired(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	_, _, _, _, lot := e.poLot(t, "RR", 10, 500)
	r := e.prepare(t, line(lot, 2))
	_, err := e.returns.CancelSupplierReturn(e.ctx, connect.NewRequest(&purchasingifacev1.CancelSupplierReturnRequest{Id: r.Id, Reason: "  "}))
	requireCancelToken(t, err, connect.CodeInvalidArgument, "purchasing.reason_required")
	require.Equal(t, int64(8), e.free(t, lot), "still held")

	resp, err := e.returns.CancelSupplierReturn(e.ctx, connect.NewRequest(&purchasingifacev1.CancelSupplierReturnRequest{Id: r.Id, Reason: "salah pilih lot"}))
	require.NoError(t, err)
	require.Equal(t, "salah pilih lot", resp.Msg.PurchaseReturn.CancelReason)
}

// The order discount reaches the lot cost: spread over the lines by their net
// subtotal, then PPN. The on-order valuation of the products page sits on the
// same basis before the goods arrive.
// acceptance: RESTOCK-48
func TestCreateReceipt_OrderDiscountReachesLotCost(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup := e.seedSupplier(t, "SUP-CD", "PBF Diskon")
	a := e.seedProduct(t, "cd-a", "Produk A", 2000)
	b := e.seedProduct(t, "cd-b", "Produk B", 2000)
	resp, err := e.pos.CreatePurchaseOrder(e.ctx, connect.NewRequest(&purchasingifacev1.CreatePurchaseOrderRequest{
		SupplierId: sup, CartDiscount: 1000, PpnEnabled: true, PpnRate: 11,
		Items: []*purchasingifacev1.PurchaseOrderItemInput{
			{ProductId: a, OrderedQty: 10, UnitCostPrice: 600}, // 6 000 -> share 600
			{ProductId: b, OrderedQty: 10, UnitCostPrice: 400}, // 4 000 -> share 400
		},
	}))
	require.NoError(t, err)
	po := resp.Msg.Order
	e.sendPO(t, po.Id)
	itemOf := map[string]string{}
	for _, it := range po.Items {
		itemOf[it.ProductId] = it.Id
	}

	// Before the goods arrive: on-order value = what the lots will cost.
	// A: (6 000 - 600) x 1.11 / 10 = 599.4 -> 599 per tablet.
	ps := productsvc.NewProductService(e.db)
	got, err := ps.GetProduct(e.ctx, connect.NewRequest(&inventoryifacev1.GetProductRequest{Id: a}))
	require.NoError(t, err)
	require.Equal(t, int64(10*599), got.Msg.Product.OnOrderValuation)

	e.receiveQty(t, po.Id, itemOf[a], 10, "CD-A")
	e.receiveQty(t, po.Id, itemOf[b], 4, "CD-B")
	var lotA, lotB model.Batch
	require.NoError(t, e.db.Where("batch_number = ?", "CD-A").First(&lotA).Error)
	require.NoError(t, e.db.Where("batch_number = ?", "CD-B").First(&lotB).Error)
	require.Equal(t, int64(599), lotA.CostPrice)
	// B: (4 000 - 400) x 1.11 / 10 = 399.6 -> 400.
	require.Equal(t, int64(400), lotB.CostPrice)

	// Without an order discount the cost is the old one, to the rupiah.
	plain := e.createPO(t, sup, a, 10, 600)
	e.sendPO(t, plain.Id)
	e.receiveQty(t, plain.Id, plain.Items[0].Id, 10, "CD-P")
	var lotP model.Batch
	require.NoError(t, e.db.Where("batch_number = ?", "CD-P").First(&lotP).Error)
	require.Equal(t, int64(600), lotP.CostPrice)
}
