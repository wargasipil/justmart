package purchasing_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
)

// Typed errors (docs/errors.md, card E4): a restock's refusals carry the data
// a shop user needs: the order number and its status, the line's product with
// the unit and what remains, the lot, the amounts, the closing date.
// acceptance: ERR-35
func TestTypedErrors_RestockRefusalsCarryData(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup := e.seedSupplier(t, "TE-SUP", "PBF Sehat")
	prod, box := e.seedProductWithBox(t, "TE-AMX", "Amoxicillin 500", 1000, 10)

	// A DRAFT order is not receivable: the order number and its status.
	resp, err := e.pos.CreatePurchaseOrder(e.ctx, connect.NewRequest(&purchasingifacev1.CreatePurchaseOrderRequest{
		SupplierId: sup,
		Items:      []*purchasingifacev1.PurchaseOrderItemInput{{ProductId: prod, ProductUnitId: box, OrderedQty: 5, PackCostPrice: 50000}},
	}))
	require.NoError(t, err)
	po := resp.Msg.Order
	item := po.Items[0].Id
	_, err = e.receipts.CreateReceipt(e.ctx, connect.NewRequest(&purchasingifacev1.CreateReceiptRequest{
		PurchaseOrderId: po.Id,
		Lines:           []*purchasingifacev1.ReceiveLineInput{{PurchaseOrderItemId: item, Qty: 1, ExpiryDate: "2099-12-31"}},
	}))
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
	require.Equal(t, "purchasing.po_not_receivable", errs.Token(err))
	rd, ok := errs.Detail[*purchasingifacev1.PurchaseReceiptServiceErr](err)
	require.True(t, ok)
	require.Equal(t, po.PoNo, rd.GetNotReceivable().GetPoNo())
	require.Equal(t, "DRAFT", rd.GetNotReceivable().GetStatus())

	e.sendPO(t, po.Id)
	// Sending it twice: not_sendable names the order and SENT.
	_, err = e.pos.SendPurchaseOrder(e.ctx, connect.NewRequest(&purchasingifacev1.SendPurchaseOrderRequest{Id: po.Id}))
	require.Equal(t, "purchasing.not_sendable", errs.Token(err))
	od, ok := errs.Detail[*purchasingifacev1.PurchaseOrderServiceErr](err)
	require.True(t, ok)
	require.Equal(t, "SENT", od.GetNotSendable().GetStatus())

	// 5 boxes ordered, 3 arrive; then 3 more boxes is more than the 2 left.
	_, err = e.receipts.CreateReceipt(e.ctx, connect.NewRequest(&purchasingifacev1.CreateReceiptRequest{
		PurchaseOrderId: po.Id,
		Lines:           []*purchasingifacev1.ReceiveLineInput{{PurchaseOrderItemId: item, ProductUnitId: box, Qty: 3, ExpiryDate: "2099-12-31", BatchNumber: "AMX-1"}},
	}))
	require.NoError(t, err)
	_, err = e.receipts.CreateReceipt(e.ctx, connect.NewRequest(&purchasingifacev1.CreateReceiptRequest{
		PurchaseOrderId: po.Id,
		Lines:           []*purchasingifacev1.ReceiveLineInput{{PurchaseOrderItemId: item, ProductUnitId: box, Qty: 3, ExpiryDate: "2099-12-31"}},
	}))
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
	require.Equal(t, "purchasing.receive_exceeds_remaining", errs.Token(err))
	rd, ok = errs.Detail[*purchasingifacev1.PurchaseReceiptServiceErr](err)
	require.True(t, ok)
	ex := rd.GetExceedsRemaining()
	require.Equal(t, item, ex.GetPurchaseOrderItemId())
	require.Equal(t, "Amoxicillin 500", ex.GetProductName())
	require.Equal(t, "box", ex.GetUnitName())
	require.Equal(t, int64(3), ex.GetRequested())
	require.Equal(t, int64(2), ex.GetRemaining())

	// Counted in tablets: 25 tablets against 20 left, in the base unit.
	var base model.ProductUnit
	require.NoError(t, e.db.Where("product_id = ? AND is_base", prod).First(&base).Error)
	_, err = e.receipts.CreateReceipt(e.ctx, connect.NewRequest(&purchasingifacev1.CreateReceiptRequest{
		PurchaseOrderId: po.Id,
		Lines:           []*purchasingifacev1.ReceiveLineInput{{PurchaseOrderItemId: item, ProductUnitId: base.ID, Qty: 25, ExpiryDate: "2099-12-31"}},
	}))
	rd, _ = errs.Detail[*purchasingifacev1.PurchaseReceiptServiceErr](err)
	ex = rd.GetExceedsRemaining()
	require.Equal(t, "tablet", ex.GetUnitName())
	require.Equal(t, int64(25), ex.GetRequested())
	require.Equal(t, int64(20), ex.GetRemaining())

	// A partly received order cannot be voided.
	_, err = e.pos.VoidPurchaseOrder(e.ctx, connect.NewRequest(&purchasingifacev1.VoidPurchaseOrderRequest{Id: po.Id}))
	require.Equal(t, "purchasing.not_voidable", errs.Token(err))
	od, _ = errs.Detail[*purchasingifacev1.PurchaseOrderServiceErr](err)
	require.Equal(t, "PARTIALLY_RECEIVED", od.GetNotVoidable().GetStatus())

	// A lot that was sold from cannot be cancelled: the receipt, the lot, the product.
	rcpts, err := e.receipts.ListReceipts(e.ctx, connect.NewRequest(&purchasingifacev1.ListReceiptsRequest{PurchaseOrderId: po.Id}))
	require.NoError(t, err)
	rcpt := rcpts.Msg.Receipts[0]
	riID, batchID := e.receiptItem(t, rcpt.Id)
	wh := e.getPO(t, po.Id).WarehouseId

	// The same receipt line twice in one return.
	_, err = e.returns.CreatePurchaseReturn(e.ctx, connect.NewRequest(&purchasingifacev1.CreatePurchaseReturnRequest{
		PurchaseOrderId: po.Id, Reason: "rusak",
		Lines: []*purchasingifacev1.ReturnLineInput{{PurchaseReceiptItemId: riID, Qty: 1}, {PurchaseReceiptItemId: riID, Qty: 1}},
	}))
	require.Equal(t, "purchasing.duplicate_line", errs.Token(err))
	ret, ok := errs.Detail[*purchasingifacev1.PurchaseReturnServiceErr](err)
	require.True(t, ok)
	require.Equal(t, "Amoxicillin 500", ret.GetDuplicateLine().GetProductName())

	require.NoError(t, e.db.Create(&model.StockMovement{BatchID: batchID, Qty: -25, Type: "SALE", UserID: e.ownerID, WarehouseID: wh}).Error)
	_, err = e.cancelReceipt(rcpt.Id, "salah input")
	require.Equal(t, "purchasing.receipt_lot_consumed", errs.Token(err))
	rd, _ = errs.Detail[*purchasingifacev1.PurchaseReceiptServiceErr](err)
	require.Equal(t, rcpt.ReceiptNo, rd.GetLotConsumed().GetReceiptNo())
	require.Equal(t, "AMX-1", rd.GetLotConsumed().GetBatchNumber())
	require.Equal(t, "Amoxicillin 500", rd.GetLotConsumed().GetProductName())

	// Returning 1 box when 5 tablets are left: the lot, in tablets.
	_, err = e.doReturn(po.Id, riID, 1, "rusak")
	require.Equal(t, "purchasing.return_exceeds_on_hand", errs.Token(err))
	short := errs.CommonOf(err).GetLotInsufficientStock()
	require.Equal(t, "AMX-1", short.GetBatchNumber())
	require.Equal(t, "tablet", short.GetUnitName())
	require.Equal(t, int64(5), short.GetAvailable())
	require.Equal(t, int64(10), short.GetRequested())

	// Paying more than is owed: the amount asked and what is still owed.
	owed := e.getPO(t, po.Id).OrderedTotal
	_, err = e.payments.PayPurchase(e.ctx, connect.NewRequest(&purchasingifacev1.PayPurchaseRequest{PurchaseOrderId: po.Id, Amount: owed + 1}))
	require.Equal(t, "purchasing.overpay", errs.Token(err))
	pd, ok := errs.Detail[*purchasingifacev1.PurchasePaymentServiceErr](err)
	require.True(t, ok)
	require.Equal(t, owed+1, pd.GetOverpay().GetRequestedAmount())
	require.Equal(t, owed, pd.GetOverpay().GetOutstandingAmount())
	require.Equal(t, po.PoNo, pd.GetOverpay().GetPoNo())

	// A payment dated tomorrow is a date rule on paid_on.
	_, err = e.payments.PayPurchase(e.ctx, connect.NewRequest(&purchasingifacev1.PayPurchaseRequest{
		PurchaseOrderId: po.Id, Amount: 1, PaidOn: time.Now().Add(48 * time.Hour).Unix(),
	}))
	require.Equal(t, "purchasing.paid_on_future", errs.Token(err))
	require.Equal(t, "paid_on", errs.CommonOf(err).GetInvalidField().GetField())
	require.Equal(t, "not_future", errs.CommonOf(err).GetInvalidField().GetRule())

	// Tutup buku: a payment inside the closed period names the closing day.
	now := time.Now()
	closed := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.Local).AddDate(0, 0, -3)
	require.NoError(t, e.db.Model(&model.FinanceBooks{}).Where("id = 1").Update("closed_through", closed.Format("2006-01-02")).Error)
	paidOn := closed.Add(-24 * time.Hour).Add(time.Hour)
	_, err = e.payments.PayPurchase(e.ctx, connect.NewRequest(&purchasingifacev1.PayPurchaseRequest{
		PurchaseOrderId: po.Id, Amount: 1, PaidOn: paidOn.Unix(),
	}))
	require.Equal(t, "finance.period_closed", errs.Token(err))
	fd, ok := errs.Detail[*financeifacev1.FinanceServiceErr](err)
	require.True(t, ok)
	require.Equal(t, closed.Unix(), fd.GetPeriodClosed().GetClosedThroughUnix())
	require.Equal(t, paidOn.Unix(), fd.GetPeriodClosed().GetDateUnix())

	// An unknown order, a missing supplier, a bad discount.
	_, err = e.pos.GetPurchaseOrder(e.ctx, connect.NewRequest(&purchasingifacev1.GetPurchaseOrderRequest{Id: "00000000-0000-0000-0000-00000000dead"}))
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(err))
	require.Equal(t, "purchase_order", errs.CommonOf(err).GetNotFound().GetEntity())
	_, err = e.pos.CreatePurchaseOrder(e.ctx, connect.NewRequest(&purchasingifacev1.CreatePurchaseOrderRequest{
		Items: []*purchasingifacev1.PurchaseOrderItemInput{{ProductId: prod, OrderedQty: 1}},
	}))
	require.Equal(t, "purchasing.supplier_required", errs.Token(err))
	require.Equal(t, "supplier_id", errs.CommonOf(err).GetInvalidField().GetField())
	_, err = e.pos.CreatePurchaseOrder(e.ctx, connect.NewRequest(&purchasingifacev1.CreatePurchaseOrderRequest{
		SupplierId: sup,
		Items:      []*purchasingifacev1.PurchaseOrderItemInput{{ProductId: prod, OrderedQty: 1, UnitCostPrice: 100, DiscountType: "PERCENT", DiscountValue: 12000}},
	}))
	require.Equal(t, "purchasing.discount_percent_range", errs.Token(err))
	inv := errs.CommonOf(err).GetInvalidField()
	require.Equal(t, "discount_percent", inv.GetField())
	require.Equal(t, int64(100), inv.GetMax())
}

// An order SENT with a receipt cannot be edited; a unit that is not bought
// names the product and the unit.
// acceptance: ERR-35
func TestTypedErrors_RestockEditAndUnit(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup := e.seedSupplier(t, "TE-SUP2", "PBF Maju")
	prod := e.seedProduct(t, "TE-PCT", "Paracetamol 500", 500)
	po := e.createPO(t, sup, prod, 10, 400)
	e.sendPO(t, po.Id)
	e.receiveFull(t, po.Id, po.Items[0].Id, 4, "P-1")

	_, err := e.pos.UpdatePurchaseOrder(e.ctx, connect.NewRequest(&purchasingifacev1.UpdatePurchaseOrderRequest{Id: po.Id}))
	require.Equal(t, "purchasing.not_editable", errs.Token(err))
	od, ok := errs.Detail[*purchasingifacev1.PurchaseOrderServiceErr](err)
	require.True(t, ok)
	require.Equal(t, po.PoNo, od.GetNotEditable().GetPoNo())
	require.Equal(t, "PARTIALLY_RECEIVED", od.GetNotEditable().GetStatus())

	// A strip that is sellable but not purchasable.
	var strip model.ProductUnit
	require.NoError(t, e.db.Create(&model.ProductUnit{ProductID: prod, Name: "strip", Factor: 10, Sellable: true, Active: true}).Error)
	require.NoError(t, e.db.Where("product_id = ? AND name = ?", prod, "strip").First(&strip).Error)
	require.NoError(t, e.db.Model(&model.ProductUnit{}).Where("id = ?", strip.ID).Update("purchasable", false).Error)
	_, err = e.pos.CreatePurchaseOrder(e.ctx, connect.NewRequest(&purchasingifacev1.CreatePurchaseOrderRequest{
		SupplierId: sup,
		Items:      []*purchasingifacev1.PurchaseOrderItemInput{{ProductId: prod, ProductUnitId: strip.ID, OrderedQty: 1, PackCostPrice: 4000}},
	}))
	require.Equal(t, "purchasing.unit_not_purchasable", errs.Token(err))
	od, _ = errs.Detail[*purchasingifacev1.PurchaseOrderServiceErr](err)
	require.Equal(t, "Paracetamol 500", od.GetUnitNotPurchasable().GetProductName())
	require.Equal(t, "strip", od.GetUnitNotPurchasable().GetUnitName())

	// An archived Kas & bank account names itself.
	acc := model.FinancialAccount{Type: "CASH", Name: "Kas Lama", Status: "ARCHIVED", CreatedBy: e.ownerID}
	require.NoError(t, e.db.Create(&acc).Error)
	_, err = e.payments.PayPurchase(e.ctx, connect.NewRequest(&purchasingifacev1.PayPurchaseRequest{PurchaseOrderId: po.Id, Amount: 100, AccountId: acc.ID}))
	require.Equal(t, "finance.account_archived", errs.Token(err))
	require.Equal(t, "Kas Lama", errs.CommonOf(err).GetArchived().GetName())
}
