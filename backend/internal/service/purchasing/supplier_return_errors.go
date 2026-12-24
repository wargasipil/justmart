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

// Typed errors of the supplier returns (card RT1; docs/errors.md).

func errDateFuture(field string, t time.Time) *connect.Error {
	return errs.Invalid("purchasing.date_in_future", &errorifacev1.InvalidFieldErr{
		Field: field, Rule: "not_future", Value: t.In(time.Local).Format(common.DateLayout),
	})
}

func errs404Supplier(id string) *connect.Error {
	return errs.NotFound("purchasing.supplier_not_found", "supplier", id, "")
}

func errAccountNotFound(id string) *connect.Error {
	return errs.NotFound("finance.account_not_found", "account", id, "")
}

func errAccountArchived(id, name string) *connect.Error {
	return errs.Archived("finance.account_archived", "account", id, name)
}

func returnStatus(r *model.PurchaseReturn) *purchasingifacev1.ReturnStatusErr {
	return &purchasingifacev1.ReturnStatusErr{PurchaseReturnId: r.ID, ReturnNo: common.Deref(r.ReturnNo), Status: r.Status}
}

func errReturnNotSendable(r *model.PurchaseReturn) *connect.Error {
	return returnErr(connect.CodeFailedPrecondition, "purchasing.return_not_sendable", &purchasingifacev1.PurchaseReturnServiceErr{
		Error: &purchasingifacev1.PurchaseReturnServiceErr_NotSendable{NotSendable: returnStatus(r)},
	})
}

func errReturnNotCancellable(r *model.PurchaseReturn) *connect.Error {
	return returnErr(connect.CodeFailedPrecondition, "purchasing.return_not_cancellable", &purchasingifacev1.PurchaseReturnServiceErr{
		Error: &purchasingifacev1.PurchaseReturnServiceErr_NotCancellable{NotCancellable: returnStatus(r)},
	})
}

func errReturnNotSettleable(r *model.PurchaseReturn) *connect.Error {
	return returnErr(connect.CodeFailedPrecondition, "purchasing.return_not_settleable", &purchasingifacev1.PurchaseReturnServiceErr{
		Error: &purchasingifacev1.PurchaseReturnServiceErr_NotSettleable{NotSettleable: returnStatus(r)},
	})
}

func errSupplierMismatch(tx *gorm.DB, lot *model.Batch, supplierID string) *connect.Error {
	supName := func(id string) string {
		var s model.Supplier
		_ = tx.Select("id, name").Where("id = ?", id).Limit(1).Find(&s).Error
		return s.Name
	}
	return returnErr(connect.CodeFailedPrecondition, "purchasing.return_supplier_mismatch", &purchasingifacev1.PurchaseReturnServiceErr{
		Error: &purchasingifacev1.PurchaseReturnServiceErr_SupplierMismatch{SupplierMismatch: &purchasingifacev1.ReturnSupplierMismatchErr{
			BatchId: lot.ID, BatchNumber: lot.BatchNumber, ProductName: common.ProductNameOf(tx, lot.ProductID),
			SupplierId: supplierID, SupplierName: supName(supplierID), OtherSupplierName: supName(common.Deref(lot.SupplierID)),
		}},
	})
}

func errDuplicateBatch(tx *gorm.DB, lot *model.Batch) *connect.Error {
	return returnErr(connect.CodeInvalidArgument, "purchasing.return_duplicate_batch", &purchasingifacev1.PurchaseReturnServiceErr{
		Error: &purchasingifacev1.PurchaseReturnServiceErr_DuplicateBatch{DuplicateBatch: &purchasingifacev1.ReturnBatchDuplicateErr{
			BatchId: lot.ID, BatchNumber: lot.BatchNumber, ProductName: common.ProductNameOf(tx, lot.ProductID),
		}},
	})
}

func returnItem(tx *gorm.DB, it *model.PurchaseReturnItem, id string) *purchasingifacev1.ReturnItemErr {
	out := &purchasingifacev1.ReturnItemErr{ItemId: id}
	if it != nil {
		out.ProductName = common.ProductNameOf(tx, it.ProductID)
	}
	return out
}

func errItemSettled(tx *gorm.DB, it *model.PurchaseReturnItem) *connect.Error {
	return returnErr(connect.CodeFailedPrecondition, "purchasing.return_item_settled", &purchasingifacev1.PurchaseReturnServiceErr{
		Error: &purchasingifacev1.PurchaseReturnServiceErr_ItemSettled{ItemSettled: returnItem(tx, it, it.ID)},
	})
}

func errItemNotFound(tx *gorm.DB, id string) *connect.Error {
	return returnErr(connect.CodeInvalidArgument, "purchasing.return_item_not_found", &purchasingifacev1.PurchaseReturnServiceErr{
		Error: &purchasingifacev1.PurchaseReturnServiceErr_ItemNotFound{ItemNotFound: returnItem(tx, nil, id)},
	})
}

func errSettleOver(tx *gorm.DB, it *model.PurchaseReturnItem, requested int64) *connect.Error {
	return returnErr(connect.CodeInvalidArgument, "purchasing.return_settle_over", &purchasingifacev1.PurchaseReturnServiceErr{
		Error: &purchasingifacev1.PurchaseReturnServiceErr_SettleOver{SettleOver: &purchasingifacev1.ReturnSettleOverErr{
			ItemId: it.ID, ProductName: common.ProductNameOf(tx, it.ProductID), ValueAmount: it.Value, RequestedAmount: requested,
		}},
	})
}

func billOrder(tx *gorm.DB, po *model.PurchaseOrder, requested int64) *purchasingifacev1.ReturnBillOrderErr {
	var s model.Supplier
	_ = tx.Select("id, name").Where("id = ?", po.SupplierID).Limit(1).Find(&s).Error
	return &purchasingifacev1.ReturnBillOrderErr{
		PurchaseOrderId: po.ID, PoNo: common.Deref(po.PoNo), SupplierName: s.Name,
		OutstandingAmount: po.OrderedTotal - po.PaidAmount - po.ReturnedAmount, RequestedAmount: requested,
	}
}

// errBillOrder: Potong tagihan on an order of another supplier, or one that
// is not open (draft, voided).
func errBillOrder(tx *gorm.DB, po *model.PurchaseOrder, requested int64) *connect.Error {
	return returnErr(connect.CodeFailedPrecondition, "purchasing.return_bill_order", &purchasingifacev1.PurchaseReturnServiceErr{
		Error: &purchasingifacev1.PurchaseReturnServiceErr_BillOrder{BillOrder: billOrder(tx, po, requested)},
	})
}

func errBillOver(tx *gorm.DB, po *model.PurchaseOrder, requested int64) *connect.Error {
	return returnErr(connect.CodeFailedPrecondition, "purchasing.return_bill_over", &purchasingifacev1.PurchaseReturnServiceErr{
		Error: &purchasingifacev1.PurchaseReturnServiceErr_BillOver{BillOver: billOrder(tx, po, requested)},
	})
}

func creditShort(tx *gorm.DB, supplierID string, balance, requested int64) *purchasingifacev1.SupplierCreditShortErr {
	var s model.Supplier
	_ = tx.Select("id, name").Where("id = ?", supplierID).Limit(1).Find(&s).Error
	return &purchasingifacev1.SupplierCreditShortErr{SupplierId: supplierID, SupplierName: s.Name, BalanceAmount: balance, RequestedAmount: requested}
}

func errCreditShort(tx *gorm.DB, supplierID string, balance, requested int64) *connect.Error {
	return returnErr(connect.CodeFailedPrecondition, "purchasing.credit_short", &purchasingifacev1.PurchaseReturnServiceErr{
		Error: &purchasingifacev1.PurchaseReturnServiceErr_CreditShort{CreditShort: creditShort(tx, supplierID, balance, requested)},
	})
}

func errPaymentCreditShort(tx *gorm.DB, supplierID string, balance, requested int64) *connect.Error {
	return paymentErr(connect.CodeFailedPrecondition, "purchasing.credit_short", &purchasingifacev1.PurchasePaymentServiceErr{
		Error: &purchasingifacev1.PurchasePaymentServiceErr_CreditShort{CreditShort: creditShort(tx, supplierID, balance, requested)},
	})
}
