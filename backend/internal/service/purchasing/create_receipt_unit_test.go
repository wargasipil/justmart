package purchasing_test

import (
	"errors"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
)

// stripBoxPO seeds a product in tablet with a strip of 10 and a box of 100,
// orders 2 box at Rp 65.000 per box (200 tablets, Rp 650 a tablet), sends the
// order and returns it with the strip and box unit ids.
func (e *poEnv) stripBoxPO(t *testing.T, code string) (po *purchasingifacev1.PurchaseOrder, stripID, boxID string) {
	t.Helper()
	supID := e.seedSupplier(t, code, code+" supplier")
	resp, err := e.products.CreateProduct(e.ctx, connect.NewRequest(&inventoryifacev1.CreateProductRequest{
		Sku: code + "-sku", Name: code + " product", Unit: "tablet", UnitPrice: 1_000,
		Units: []*inventoryifacev1.ProductUnitInput{
			{Name: "strip", Factor: 10, Purchasable: true, Sellable: true, Active: true},
			{Name: "box", Factor: 100, Purchasable: true, Sellable: true, Active: true},
		},
	}))
	require.NoError(t, err)
	for _, u := range resp.Msg.Product.Units {
		switch u.Name {
		case "strip":
			stripID = u.Id
		case "box":
			boxID = u.Id
		}
	}
	require.NotEmpty(t, stripID)
	require.NotEmpty(t, boxID)
	poResp, err := e.pos.CreatePurchaseOrder(e.ctx, connect.NewRequest(&purchasingifacev1.CreatePurchaseOrderRequest{
		SupplierId: supID,
		Items: []*purchasingifacev1.PurchaseOrderItemInput{{
			ProductId: resp.Msg.Product.Id, ProductUnitId: boxID, OrderedQty: 2,
			PackCostPrice: 65_000, UnitCostPrice: 650,
		}},
	}))
	require.NoError(t, err)
	e.sendPO(t, poResp.Msg.Order.Id)
	return poResp.Msg.Order, stripID, boxID
}

func (e *poEnv) receiveIn(po *purchasingifacev1.PurchaseOrder, unitID string, qty int32, batchNo string) error {
	_, err := e.receipts.CreateReceipt(e.ctx, connect.NewRequest(&purchasingifacev1.CreateReceiptRequest{
		PurchaseOrderId: po.Id,
		Lines: []*purchasingifacev1.ReceiveLineInput{{
			PurchaseOrderItemId: po.Items[0].Id, Qty: qty, ProductUnitId: unitID,
			ExpiryDate: "2099-12-31", BatchNumber: batchNo,
		}},
	}))
	return err
}

func tokenOf(t *testing.T, err error) string {
	t.Helper()
	require.Error(t, err)
	var ce *connect.Error
	require.True(t, errors.As(err, &ce))
	return ce.Message()
}

// Ordered in box, the goods come as strips: 5 strip = 50 tablets in stock, the
// lot costs what the order line says per tablet (and keeps the box's exact
// price), and what is left is still counted in tablets, so 16 more strips
// (160 > 150) are refused while 15 close the order.
//
// acceptance: RESTOCK-34
func TestCreateReceipt_InAnotherUnit(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	po, stripID, _ := e.stripBoxPO(t, "RCV-UNIT")

	require.NoError(t, e.receiveIn(po, stripID, 5, "RCV-UNIT-B1"))

	b := e.batchByNumber(t, "RCV-UNIT-B1")
	require.Equal(t, int64(650), b.CostPrice)
	require.Equal(t, int64(65_000), b.CostPackPrice, "the order line's box price, whatever unit came")
	require.Equal(t, int64(100), b.CostPackFactor)
	var stock int64
	require.NoError(t, e.db.Model(&model.StockMovement{}).Where("batch_id = ?", b.ID).
		Select("COALESCE(SUM(qty), 0)").Scan(&stock).Error)
	require.Equal(t, int64(50), stock)

	var ri model.PurchaseReceiptItem
	require.NoError(t, e.db.Where("batch_id = ?", b.ID).First(&ri).Error)
	require.Equal(t, int32(50), ri.Qty)
	require.Equal(t, "strip", ri.UnitName)
	require.Equal(t, int64(10), ri.UnitFactor)

	err := e.receiveIn(po, stripID, 16, "RCV-UNIT-B2")
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
	require.Equal(t, "purchasing.receive_exceeds_remaining", tokenOf(t, err))
	// The refusal names the line, in the unit it was counted in (card E4).
	ex, ok := errs.Detail[*purchasingifacev1.PurchaseReceiptServiceErr](err)
	require.True(t, ok)
	require.Equal(t, "RCV-UNIT product", ex.GetExceedsRemaining().GetProductName())
	require.Equal(t, "strip", ex.GetExceedsRemaining().GetUnitName())
	require.Equal(t, int64(16), ex.GetExceedsRemaining().GetRequested())
	require.Equal(t, int64(15), ex.GetExceedsRemaining().GetRemaining())

	require.NoError(t, e.receiveIn(po, stripID, 15, "RCV-UNIT-B3"))
	var item model.PurchaseOrderItem
	require.NoError(t, e.db.Where("id = ?", po.Items[0].Id).First(&item).Error)
	require.Equal(t, int32(200), item.ReceivedQty)
	var o model.PurchaseOrder
	require.NoError(t, e.db.Where("id = ?", po.Id).First(&o).Error)
	require.Equal(t, "RECEIVED", o.Status)
}

// The order line's own unit still receives after it stopped being a buying
// unit (or was archived): it is read at the factor the order was counted in.
// Another unit that is not purchasable is refused with a token.
//
// acceptance: RESTOCK-35
func TestCreateReceipt_LineUnitNoLongerPurchasable(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	po, stripID, boxID := e.stripBoxPO(t, "RCV-OLDU")
	require.NoError(t, e.db.Model(&model.ProductUnit{}).Where("id IN ?", []string{boxID, stripID}).
		Updates(map[string]any{"purchasable": false}).Error)
	require.NoError(t, e.db.Model(&model.ProductUnit{}).Where("id = ?", boxID).
		Update("active", false).Error)

	// The line's unit, named or left empty.
	require.NoError(t, e.receiveIn(po, boxID, 1, "RCV-OLDU-B1"))
	require.NoError(t, e.receiveIn(po, "", 1, "RCV-OLDU-B2"))
	var item model.PurchaseOrderItem
	require.NoError(t, e.db.Where("id = ?", po.Items[0].Id).First(&item).Error)
	require.Equal(t, int32(200), item.ReceivedQty)
	var ri model.PurchaseReceiptItem
	require.NoError(t, e.db.Where("batch_number = ?", "RCV-OLDU-B1").First(&ri).Error)
	require.Equal(t, "box", ri.UnitName)

	// A second order, received in the strip that is no longer bought.
	po2, strip2, _ := e.stripBoxPO(t, "RCV-OLDU2")
	require.NoError(t, e.db.Model(&model.ProductUnit{}).Where("id = ?", strip2).
		Update("purchasable", false).Error)
	err := e.receiveIn(po2, strip2, 1, "RCV-OLDU2-B1")
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
	require.Equal(t, "purchasing.unit_not_purchasable", tokenOf(t, err))
	un, ok := errs.Detail[*purchasingifacev1.PurchaseReceiptServiceErr](err)
	require.True(t, ok)
	require.Equal(t, "RCV-OLDU2 product", un.GetUnitNotPurchasable().GetProductName())
	require.Equal(t, "strip", un.GetUnitNotPurchasable().GetUnitName())
}
