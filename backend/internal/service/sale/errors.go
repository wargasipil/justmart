package sale

import (
	"errors"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	prescriptionsvc "github.com/justmart/backend/internal/service/prescription"
)

// The sale service's typed errors (docs/errors.md, card E2): the token stays
// the Connect message (what the old screens at /lama map) and the detail is a
// SaleServiceErr case, or a CommonErr for the errors every service has.

func saleErr(code connect.Code, token string, e *posifacev1.SaleServiceErr) *connect.Error {
	return errs.New(code, token, e)
}

func errSaleNotFound(id string) *connect.Error {
	return errs.NotFound("sale.not_found", "sale", id, "")
}

func errItemNotFound(id string) *connect.Error {
	return errs.NotFound(ItemNotFoundToken, "sale_item", id, "")
}

func errSaleIDRequired() *connect.Error {
	return errs.Required("sale.id_required", "sale_id")
}

func errCartEmpty() *connect.Error {
	return saleErr(connect.CodeFailedPrecondition, "sale.cart_empty", &posifacev1.SaleServiceErr{
		Error: &posifacev1.SaleServiceErr_CartEmpty{CartEmpty: &posifacev1.CartEmptyErr{}},
	})
}

// errNotDraft: the sale is COMPLETED / VOIDED (a dead cart). POS reads the
// token to replace it with a fresh draft.
func errNotDraft(s *model.Sale) *connect.Error {
	return saleErr(connect.CodeFailedPrecondition, "sale.not_draft", &posifacev1.SaleServiceErr{
		Error: &posifacev1.SaleServiceErr_NotDraft{NotDraft: &posifacev1.SaleNotDraftErr{
			SaleId: s.ID, SaleNo: common.Deref(s.SaleNo), Status: s.Status,
		}},
	})
}

func errNotCompleted(s *model.Sale) *connect.Error {
	return saleErr(connect.CodeFailedPrecondition, "sale.not_completed", &posifacev1.SaleServiceErr{
		Error: &posifacev1.SaleServiceErr_NotCompleted{NotCompleted: &posifacev1.SaleNotCompletedErr{
			SaleId: s.ID, SaleNo: common.Deref(s.SaleNo), Status: s.Status,
		}},
	})
}

func errBillPartPaid(paid int64, parts int32) *connect.Error {
	return saleErr(connect.CodeFailedPrecondition, "sale.bill_part_paid", &posifacev1.SaleServiceErr{
		Error: &posifacev1.SaleServiceErr_BillPartPaid{BillPartPaid: &posifacev1.BillPartPaidErr{
			PaidParts: int32(paid), SplitParts: parts,
		}},
	})
}

func errPaidTooLow(paid, due int64) *connect.Error {
	return saleErr(connect.CodeInvalidArgument, "sale.paid_too_low", &posifacev1.SaleServiceErr{
		Error: &posifacev1.SaleServiceErr_PaidTooLow{PaidTooLow: &posifacev1.PaidTooLowErr{PaidAmount: paid, DueAmount: due}},
	})
}

func errTenderInvalid() *connect.Error {
	return saleErr(connect.CodeInvalidArgument, "sale.tender_invalid", &posifacev1.SaleServiceErr{
		Error: &posifacev1.SaleServiceErr_TenderInvalid{TenderInvalid: &posifacev1.TenderInvalidErr{}},
	})
}

func errSplitSumMismatch(code connect.Code, sum, total int64) *connect.Error {
	return saleErr(code, "sale.split_sum_mismatch", &posifacev1.SaleServiceErr{
		Error: &posifacev1.SaleServiceErr_SplitSumMismatch{SplitSumMismatch: &posifacev1.SplitSumMismatchErr{
			TendersAmount: sum, TotalAmount: total,
		}},
	})
}

func errOptionInvalid(productID, productName string) *connect.Error {
	return saleErr(connect.CodeInvalidArgument, OptionInvalidToken, &posifacev1.SaleServiceErr{
		Error: &posifacev1.SaleServiceErr_OptionInvalid{OptionInvalid: &posifacev1.OptionInvalidErr{
			ProductId: productID, ProductName: productName,
		}},
	})
}

// Discount rules (a line or the cart).
func errDiscountNegative() *connect.Error {
	return errs.Min("sale.discount_negative", "discount_value", 0)
}

func errDiscountTypeInvalid() *connect.Error {
	return errs.Invalid("sale.discount_type_invalid", &errorifacev1.InvalidFieldErr{
		Field: "discount_type", Rule: "allowed", Allowed: []string{discountFixed, discountPercent},
	})
}

func errDiscountPercentRange() *connect.Error {
	return errs.Invalid("sale.discount_percent_range", &errorifacev1.InvalidFieldErr{
		Field: "discount_percent", Rule: "range", Min: 0, Max: 100,
	})
}

func errMaxLen(token, field string, max int) *connect.Error {
	return errs.Invalid(token, &errorifacev1.InvalidFieldErr{Field: field, Rule: "max_len", Max: int64(max)})
}

// productName reads a product's name for an error ("" when it is gone).
func productName(tx *gorm.DB, id string) string {
	var p model.Product
	if tx.Select("id", "name").Where("id = ?", id).Limit(1).Find(&p).Error != nil {
		return ""
	}
	return p.Name
}

// unixOfDay is the shop-local midnight of a YYYY-MM-DD day (0 if unparsable).
func unixOfDay(day string) int64 {
	d, err := time.ParseInLocation(dueDateLayout, day, time.Local)
	if err != nil {
		return 0
	}
	return d.Unix()
}

// errNoCompletionTime: a COMPLETED sale without completed_at is broken data,
// not something the user can fix: the error gate hides it behind a reference.
var errNoCompletionTime = errors.New("completed sale has no completion timestamp")

func errOnTable(tx *gorm.DB, s *model.Sale) *connect.Error {
	var t model.DiningTable
	id := common.Deref(s.TableID)
	if id != "" {
		_ = tx.Select("id", "name").Where("id = ?", id).Limit(1).Find(&t).Error
	}
	return saleErr(connect.CodeFailedPrecondition, "sale.on_table", &posifacev1.SaleServiceErr{
		Error: &posifacev1.SaleServiceErr_OnTable{OnTable: &posifacev1.OnTableErr{TableId: id, TableName: t.Name}},
	})
}

func errRefundWindowPassed(s *model.Sale, days int32, window time.Duration) *connect.Error {
	e := &posifacev1.RefundWindowPassedErr{SaleId: s.ID, SaleNo: common.Deref(s.SaleNo), WindowDays: days}
	if s.CompletedAt != nil {
		e.CompletedUnix = s.CompletedAt.Unix()
		e.DeadlineUnix = s.CompletedAt.Add(window).Unix()
	}
	return saleErr(connect.CodeFailedPrecondition, "sale.refund_window_passed", &posifacev1.SaleServiceErr{
		Error: &posifacev1.SaleServiceErr_RefundWindowPassed{RefundWindowPassed: e},
	})
}

func errRxNotActive(rx *model.Prescription, now time.Time) *connect.Error {
	return saleErr(connect.CodeFailedPrecondition, "sale.rx_not_active", &posifacev1.SaleServiceErr{
		Error: &posifacev1.SaleServiceErr_RxNotActive{RxNotActive: &posifacev1.RxNotActiveErr{
			PrescriptionId: rx.ID, RxNo: common.Deref(rx.RxNo),
			Status: prescriptionsvc.ComputeStatus(rx, now), ExpiresUnix: rx.ExpiresAt.Unix(),
		}},
	})
}

func errRxPatientDiffers(tx *gorm.DB, rx *model.Prescription, customerID string) *connect.Error {
	name := func(id string) string {
		var c model.Customer
		_ = tx.Select("id", "name").Where("id = ?", id).Limit(1).Find(&c).Error
		return c.Name
	}
	return saleErr(connect.CodeFailedPrecondition, "sale.rx_patient_differs", &posifacev1.SaleServiceErr{
		Error: &posifacev1.SaleServiceErr_RxPatientDiffers{RxPatientDiffers: &posifacev1.RxPatientDiffersErr{
			RxNo: common.Deref(rx.RxNo), PatientName: name(rx.CustomerID), CustomerName: name(customerID),
		}},
	})
}

// errRxCoversLess: quantities are base units (a prescription is written in
// the product's base unit).
func errRxCoversLess(tx *gorm.DB, rx *model.Prescription, productID, name string, remaining, requested int64) *connect.Error {
	return saleErr(connect.CodeFailedPrecondition, "sale.rx_covers_less", &posifacev1.SaleServiceErr{
		Error: &posifacev1.SaleServiceErr_RxCoversLess{RxCoversLess: &posifacev1.RxCoversLessErr{
			ProductId: productID, ProductName: name, RxNo: common.Deref(rx.RxNo),
			UnitName: baseUnitName(tx, productID), Remaining: remaining, Requested: requested,
		}},
	})
}

func baseUnitName(tx *gorm.DB, productID string) string {
	var u model.ProductUnit
	_ = tx.Select("id", "name").Where("product_id = ? AND is_base", productID).Limit(1).Find(&u).Error
	return u.Name
}

// shortStockErr refuses a plain line the warehouse cannot cover: available =
// the unexpired base units it found, expired = base units past their expiry
// date (never sold). The quantities are in the line's own unit ("3 strip")
// when they divide evenly by it, else in the base unit.
func shortStockErr(tx *gorm.DB, c consumption, available, expired int64, expiredOn time.Time) *connect.Error {
	unit, factor := c.UnitName, c.UnitFactor
	if factor <= 1 || available%factor != 0 || c.Need%factor != 0 || expired%factor != 0 {
		unit, factor = baseUnitName(tx, c.ProductID), 1
	}
	name := productName(tx, c.ProductID)
	if expired > 0 {
		return saleErr(connect.CodeFailedPrecondition, "sale.stock_expired", &posifacev1.SaleServiceErr{
			Error: &posifacev1.SaleServiceErr_StockExpired{StockExpired: &posifacev1.StockExpiredErr{
				ProductId: c.ProductID, ProductName: name, UnitName: unit,
				Expired: expired / factor, Available: available / factor, Requested: c.Need / factor,
				ExpiredOnUnix: expiredOn.Unix(),
			}},
		})
	}
	return errs.InsufficientStock("sale.insufficient_stock", &errorifacev1.InsufficientStockErr{
		ProductId: c.ProductID, ProductName: name, UnitName: unit,
		Available: available / factor, Requested: c.Need / factor,
	})
}

// errRxGone: the sale's attached prescription is no longer there.
func errRxGone(id string) *connect.Error {
	return errs.Common(connect.CodeFailedPrecondition, "prescription.not_found", &errorifacev1.CommonErr{
		Error: &errorifacev1.CommonErr_NotFound{NotFound: &errorifacev1.NotFoundErr{Entity: "prescription", Id: id}},
	})
}
