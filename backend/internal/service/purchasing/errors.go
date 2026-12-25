package purchasing

import (
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// The purchasing services' typed errors (docs/errors.md, card E4). The token
// stays the Connect message (what the old screens at /lama map); the detail is
// the service's own wrapper (PurchaseOrderServiceErr, PurchaseReceiptServiceErr,
// PurchaseReturnServiceErr, PurchasePaymentServiceErr) or a shared CommonErr.
// Field names follow the frontend's catalog fields (supplier_id, amount,
// paid_on, account_id) so a dialog keeps putting a refusal on the same input.

// ---- shared ----

func errIDRequired() *connect.Error { return errs.Required("purchasing.id_required", "id") }

func errPORequired() *connect.Error {
	return errs.Required("purchasing.po_required", "purchase_order_id")
}

func errPONotFound(id string) *connect.Error {
	return errs.NotFound("purchasing.po_not_found", "purchase_order", id, "")
}

func errReceiptNotFound(id string) *connect.Error {
	return errs.NotFound("purchasing.receipt_not_found", "receipt", id, "")
}

func errReturnNotFound(id string) *connect.Error {
	return errs.NotFound("purchasing.return_not_found", "purchase_return", id, "")
}

// errLineNotFound: a line id that is not a line of this order (kept on
// InvalidArgument, the code these tokens always had).
func errLineNotFound(token, entity, id string) *connect.Error {
	return errs.Common(connect.CodeInvalidArgument, token, &errorifacev1.CommonErr{Error: &errorifacev1.CommonErr_NotFound{
		NotFound: &errorifacev1.NotFoundErr{Entity: entity, Id: id},
	}})
}

func errDate(token, field, value string) *connect.Error {
	return errs.Invalid(token, &errorifacev1.InvalidFieldErr{Field: field, Rule: "date", Value: value})
}

func errQty() *connect.Error { return errs.Min("purchasing.qty_invalid", "qty", 1) }

func errCostNegative(in interface {
	GetUnitCostPrice() int64
	GetPackCostPrice() int64
}) *connect.Error {
	field := "unit_cost_price"
	if in.GetPackCostPrice() < 0 {
		field = "pack_cost_price"
	}
	return errs.Min("purchasing.cost_negative", field, 0)
}

func orderStatus(po *model.PurchaseOrder) *purchasingifacev1.OrderStatusErr {
	return &purchasingifacev1.OrderStatusErr{PurchaseOrderId: po.ID, PoNo: common.Deref(po.PoNo), Status: po.Status}
}

// unitNotPurchasable describes the unit a line names (best effort: a unit id
// that is not there at all gives only the product).
func unitNotPurchasable(tx *gorm.DB, productID, unitID string) *purchasingifacev1.UnitNotPurchasableErr {
	var u model.ProductUnit
	if unitID != "" {
		_ = tx.Select("id", "name").Where("id = ?", unitID).Limit(1).Find(&u).Error
	}
	return &purchasingifacev1.UnitNotPurchasableErr{
		ProductId: productID, ProductName: common.ProductNameOf(tx, productID), UnitId: unitID, UnitName: u.Name,
	}
}

// ---- PurchaseOrderService ----

func orderErr(token string, e *purchasingifacev1.PurchaseOrderServiceErr) *connect.Error {
	return errs.New(connect.CodeFailedPrecondition, token, e)
}

func errNotSendable(po *model.PurchaseOrder) *connect.Error {
	return orderErr("purchasing.not_sendable", &purchasingifacev1.PurchaseOrderServiceErr{
		Error: &purchasingifacev1.PurchaseOrderServiceErr_NotSendable{NotSendable: orderStatus(po)},
	})
}

func errNotVoidable(po *model.PurchaseOrder) *connect.Error {
	return orderErr("purchasing.not_voidable", &purchasingifacev1.PurchaseOrderServiceErr{
		Error: &purchasingifacev1.PurchaseOrderServiceErr_NotVoidable{NotVoidable: orderStatus(po)},
	})
}

// errEditRefused is checkOrderEditable's refusal for token (editRefusal).
func errEditRefused(po *model.PurchaseOrder, token string) *connect.Error {
	if token == tokenEditHasReceipts {
		return orderErr(token, &purchasingifacev1.PurchaseOrderServiceErr{
			Error: &purchasingifacev1.PurchaseOrderServiceErr_EditHasReceipts{EditHasReceipts: &purchasingifacev1.EditHasReceiptsErr{
				PurchaseOrderId: po.ID, PoNo: common.Deref(po.PoNo),
			}},
		})
	}
	return orderErr(token, &purchasingifacev1.PurchaseOrderServiceErr{
		Error: &purchasingifacev1.PurchaseOrderServiceErr_NotEditable{NotEditable: orderStatus(po)},
	})
}

// errDiscount: a PO line's discount (FIXED Rupiah, or PERCENT in basis points).
func errDiscountNegative() *connect.Error {
	return errs.Min("purchasing.discount_negative", "discount_value", 0)
}

func errDiscountType(value string) *connect.Error {
	return errs.Invalid("purchasing.discount_type_invalid", &errorifacev1.InvalidFieldErr{
		Field: "discount_type", Rule: "allowed", Allowed: []string{discountFixed, discountPercent}, Value: value,
	})
}

func errDiscountPercent() *connect.Error {
	return errs.Invalid("purchasing.discount_percent_range", &errorifacev1.InvalidFieldErr{
		Field: "discount_percent", Rule: "range", Min: 0, Max: 100,
	})
}

// ---- PurchaseReceiptService ----

func receiptErr(code connect.Code, token string, e *purchasingifacev1.PurchaseReceiptServiceErr) *connect.Error {
	return errs.New(code, token, e)
}

func errNotReceivable(po *model.PurchaseOrder) *connect.Error {
	return receiptErr(connect.CodeFailedPrecondition, "purchasing.po_not_receivable", &purchasingifacev1.PurchaseReceiptServiceErr{
		Error: &purchasingifacev1.PurchaseReceiptServiceErr_NotReceivable{NotReceivable: orderStatus(po)},
	})
}

// errExceedsRemaining: requested and remaining in the unit the line was
// counted in when the remainder is whole units of it, else in the base unit.
func errExceedsRemaining(tx *gorm.DB, item *model.PurchaseOrderItem, unit *model.ProductUnit, qty int32, remainingBase int32) *connect.Error {
	unitName, requested, remaining := unit.Name, int64(qty), int64(remainingBase)
	if unit.Factor > 1 && int64(remainingBase)%unit.Factor == 0 {
		remaining = int64(remainingBase) / unit.Factor
	} else if unit.Factor > 1 {
		unitName = common.BaseUnitNameOf(tx, item.ProductID)
		requested = int64(qty) * unit.Factor
	}
	if unitName == "" {
		unitName = common.BaseUnitNameOf(tx, item.ProductID)
	}
	return receiptErr(connect.CodeFailedPrecondition, "purchasing.receive_exceeds_remaining", &purchasingifacev1.PurchaseReceiptServiceErr{
		Error: &purchasingifacev1.PurchaseReceiptServiceErr_ExceedsRemaining{ExceedsRemaining: &purchasingifacev1.ReceiveExceedsRemainingErr{
			PurchaseOrderItemId: item.ID, ProductId: item.ProductID, ProductName: common.ProductNameOf(tx, item.ProductID),
			UnitName: unitName, Requested: requested, Remaining: remaining,
		}},
	})
}

func errExpiryRequired(tx *gorm.DB, productID string) *connect.Error {
	return receiptErr(connect.CodeFailedPrecondition, "purchasing.expiry_required", &purchasingifacev1.PurchaseReceiptServiceErr{
		Error: &purchasingifacev1.PurchaseReceiptServiceErr_ExpiryRequired{ExpiryRequired: &purchasingifacev1.ReceiveExpiryRequiredErr{
			ProductId: productID, ProductName: common.ProductNameOf(tx, productID),
		}},
	})
}

func errExpiryPast(tx *gorm.DB, productID string, expiry time.Time) *connect.Error {
	return receiptErr(connect.CodeFailedPrecondition, "purchasing.expiry_past", &purchasingifacev1.PurchaseReceiptServiceErr{
		Error: &purchasingifacev1.PurchaseReceiptServiceErr_ExpiryPast{ExpiryPast: &purchasingifacev1.ReceiveExpiryPastErr{
			ProductId: productID, ProductName: common.ProductNameOf(tx, productID), ExpiryUnix: expiry.Unix(),
		}},
	})
}

func errReceiptUnitNotPurchasable(tx *gorm.DB, productID, unitID string) *connect.Error {
	return receiptErr(connect.CodeFailedPrecondition, "purchasing.unit_not_purchasable", &purchasingifacev1.PurchaseReceiptServiceErr{
		Error: &purchasingifacev1.PurchaseReceiptServiceErr_UnitNotPurchasable{UnitNotPurchasable: unitNotPurchasable(tx, productID, unitID)},
	})
}

func errOrderUnitNotPurchasable(tx *gorm.DB, productID, unitID string) *connect.Error {
	return orderErr("purchasing.unit_not_purchasable", &purchasingifacev1.PurchaseOrderServiceErr{
		Error: &purchasingifacev1.PurchaseOrderServiceErr_UnitNotPurchasable{UnitNotPurchasable: unitNotPurchasable(tx, productID, unitID)},
	})
}

// errReceiptLot: a lot of the receipt was touched since it arrived (token =
// cancelBlockedConsumed) or an open stocktake lists it (cancelBlockedStocktake).
func errReceiptLot(tx *gorm.DB, token string, r *model.PurchaseReceipt, item *model.PurchaseReceiptItem) *connect.Error {
	lot := &purchasingifacev1.ReceiptLotErr{
		ReceiptId: r.ID, ReceiptNo: common.Deref(r.ReceiptNo),
		ProductName: common.ProductNameOf(tx, item.ProductID), BatchNumber: item.BatchNumber,
	}
	e := &purchasingifacev1.PurchaseReceiptServiceErr{Error: &purchasingifacev1.PurchaseReceiptServiceErr_LotConsumed{LotConsumed: lot}}
	if token == cancelBlockedStocktake {
		e = &purchasingifacev1.PurchaseReceiptServiceErr{Error: &purchasingifacev1.PurchaseReceiptServiceErr_LotInStocktake{LotInStocktake: lot}}
	}
	return receiptErr(connect.CodeFailedPrecondition, token, e)
}

func errCancelPOClosed(po *model.PurchaseOrder) *connect.Error {
	return receiptErr(connect.CodeFailedPrecondition, cancelBlockedPOClosed, &purchasingifacev1.PurchaseReceiptServiceErr{
		Error: &purchasingifacev1.PurchaseReceiptServiceErr_PoClosed{PoClosed: orderStatus(po)},
	})
}

func errPOShortClosed(po *model.PurchaseOrder) *connect.Error {
	return receiptErr(connect.CodeFailedPrecondition, cancelBlockedShortClosed, &purchasingifacev1.PurchaseReceiptServiceErr{
		Error: &purchasingifacev1.PurchaseReceiptServiceErr_PoShortClosed{PoShortClosed: orderStatus(po)},
	})
}

func errNotClosable(po *model.PurchaseOrder) *connect.Error {
	return orderErr("purchasing.not_closable", &purchasingifacev1.PurchaseOrderServiceErr{
		Error: &purchasingifacev1.PurchaseOrderServiceErr_NotClosable{NotClosable: orderStatus(po)},
	})
}

func errCloseNothingReceived(po *model.PurchaseOrder) *connect.Error {
	return orderErr("purchasing.close_nothing_received", &purchasingifacev1.PurchaseOrderServiceErr{
		Error: &purchasingifacev1.PurchaseOrderServiceErr_CloseNothingReceived{CloseNothingReceived: orderStatus(po)},
	})
}

func errReceiptVoided(r *model.PurchaseReceipt) *connect.Error {
	return receiptErr(connect.CodeFailedPrecondition, cancelBlockedVoided, &purchasingifacev1.PurchaseReceiptServiceErr{
		Error: &purchasingifacev1.PurchaseReceiptServiceErr_AlreadyVoided{AlreadyVoided: &purchasingifacev1.ReceiptVoidedErr{
			ReceiptId: r.ID, ReceiptNo: common.Deref(r.ReceiptNo),
		}},
	})
}

// ---- PurchaseReturnService ----

func returnErr(code connect.Code, token string, e *purchasingifacev1.PurchaseReturnServiceErr) *connect.Error {
	return errs.New(code, token, e)
}

func errNotReturnable(po *model.PurchaseOrder) *connect.Error {
	return returnErr(connect.CodeFailedPrecondition, "purchasing.po_not_returnable", &purchasingifacev1.PurchaseReturnServiceErr{
		Error: &purchasingifacev1.PurchaseReturnServiceErr_NotReturnable{NotReturnable: orderStatus(po)},
	})
}

// returnLine names a receipt line (best effort).
func returnLine(tx *gorm.DB, receiptItemID string) *purchasingifacev1.ReturnLineErr {
	var ri model.PurchaseReceiptItem
	_ = tx.Select("id", "product_id").Where("id = ?", receiptItemID).Limit(1).Find(&ri).Error
	name := ""
	if ri.ProductID != "" {
		name = common.ProductNameOf(tx, ri.ProductID)
	}
	return &purchasingifacev1.ReturnLineErr{PurchaseReceiptItemId: receiptItemID, ProductName: name}
}

func errDuplicateLine(tx *gorm.DB, receiptItemID string) *connect.Error {
	return returnErr(connect.CodeInvalidArgument, "purchasing.duplicate_line", &purchasingifacev1.PurchaseReturnServiceErr{
		Error: &purchasingifacev1.PurchaseReturnServiceErr_DuplicateLine{DuplicateLine: returnLine(tx, receiptItemID)},
	})
}

func errNoBatch(tx *gorm.DB, receiptItemID string) *connect.Error {
	return returnErr(connect.CodeFailedPrecondition, "purchasing.no_batch", &purchasingifacev1.PurchaseReturnServiceErr{
		Error: &purchasingifacev1.PurchaseReturnServiceErr_NoBatch{NoBatch: returnLine(tx, receiptItemID)},
	})
}

// errReturnExceedsOnHand: the lot holds less than the return takes. In the
// receipt line's unit when both figures are whole units of it, else in the
// product's base unit.
func errReturnExceedsOnHand(tx *gorm.DB, ri *model.PurchaseReceiptItem, warehouseID string, onHand int64, qty int32) *connect.Error {
	factor := ri.UnitFactor
	if factor < 1 {
		factor = 1
	}
	short := common.LotShort(tx, *ri.BatchID, warehouseID, onHand, int64(qty)*factor)
	if factor > 1 && onHand%factor == 0 && ri.UnitName != "" {
		short.UnitName, short.Available, short.Requested = ri.UnitName, onHand/factor, int64(qty)
	}
	return errs.LotInsufficientStock("purchasing.return_exceeds_on_hand", short)
}

// ---- PurchasePaymentService ----

func paymentErr(code connect.Code, token string, e *purchasingifacev1.PurchasePaymentServiceErr) *connect.Error {
	return errs.New(code, token, e)
}

func errPOVoided(po *model.PurchaseOrder) *connect.Error {
	return paymentErr(connect.CodeFailedPrecondition, "purchasing.po_voided", &purchasingifacev1.PurchasePaymentServiceErr{
		Error: &purchasingifacev1.PurchasePaymentServiceErr_PoVoided{PoVoided: orderStatus(po)},
	})
}

func errPODraft(po *model.PurchaseOrder) *connect.Error {
	return paymentErr(connect.CodeFailedPrecondition, "purchasing.po_draft", &purchasingifacev1.PurchasePaymentServiceErr{
		Error: &purchasingifacev1.PurchasePaymentServiceErr_PoDraft{PoDraft: orderStatus(po)},
	})
}

func errOverpay(po *model.PurchaseOrder, amount int64) *connect.Error {
	return paymentErr(connect.CodeFailedPrecondition, "purchasing.overpay", &purchasingifacev1.PurchasePaymentServiceErr{
		Error: &purchasingifacev1.PurchasePaymentServiceErr_Overpay{Overpay: &purchasingifacev1.PurchaseOverpayErr{
			PurchaseOrderId: po.ID, PoNo: common.Deref(po.PoNo), RequestedAmount: amount,
			OutstandingAmount: po.OrderedTotal - po.PaidAmount - po.ReturnedAmount,
		}},
	})
}

func errAccountRequired() *connect.Error {
	return paymentErr(connect.CodeFailedPrecondition, "purchasing.account_required", &purchasingifacev1.PurchasePaymentServiceErr{
		Error: &purchasingifacev1.PurchasePaymentServiceErr_AccountRequired{AccountRequired: &purchasingifacev1.PaymentAccountRequiredErr{Field: "account_id"}},
	})
}

func errPaidOnFuture(paidAt time.Time) *connect.Error {
	return errs.Invalid("purchasing.paid_on_future", &errorifacev1.InvalidFieldErr{
		Field: "paid_on", Rule: "not_future", Value: paidAt.In(time.Local).Format(common.DateLayout),
	})
}
