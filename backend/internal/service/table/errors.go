package table

import (
	"connectrpc.com/connect"
	"gorm.io/gorm"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
)

// The Meja service's typed errors (docs/errors.md, card E5). The token stays
// the Connect message (what the old screens at /lama map); the detail is
// TableServiceErr, a shared CommonErr, or SaleServiceErr for a bill's own
// state. Field names follow the token catalog (name, seats, guests, minutes).

func tableErr(code connect.Code, token string, e *posifacev1.TableServiceErr) *connect.Error {
	return errs.New(code, token, e)
}

func errNameRequired() *connect.Error { return errs.Required("table.name_required", "name") }

func errNameTooLong(max int) *connect.Error {
	return errs.Invalid("table.name_too_long", &errorifacev1.InvalidFieldErr{Field: "name", Rule: "max_len", Max: int64(max)})
}

func errRange(token, field string, min, max int64) *connect.Error {
	return errs.Invalid(token, &errorifacev1.InvalidFieldErr{Field: field, Rule: "range", Min: min, Max: max})
}

// otherNamed finds the live row of the outlet that already has the name.
func otherNamed(tx *gorm.DB, m any, wh, name, except string) (string, string) {
	var row struct {
		ID   string
		Name string
	}
	q := tx.Model(m).Select("id", "name").Where("warehouse_id = ? AND active = ? AND lower(name) = lower(?)", wh, true, name)
	if except != "" {
		q = q.Where("id <> ?", except)
	}
	_ = q.Limit(1).Scan(&row).Error
	return row.ID, row.Name
}

func errAreaNameTaken(tx *gorm.DB, wh, name, except string) *connect.Error {
	id, other := otherNamed(tx, &model.TableArea{}, wh, name, except)
	return errs.Taken("table.area_name_taken", "table_area", "name", name, id, other)
}

func errTableNameTaken(tx *gorm.DB, wh, name, except string) *connect.Error {
	id, other := otherNamed(tx, &model.DiningTable{}, wh, name, except)
	return errs.Taken("table.name_taken", "table", "name", name, id, other)
}

func errAreaNotFound(id string) *connect.Error {
	return errs.NotFound("table.area_not_found", "table_area", id, "")
}

func errTableNotFound(id string) *connect.Error {
	return errs.NotFound("table.not_found", "table", id, "")
}

func errSaleNotFound(id string) *connect.Error {
	return errs.NotFound("sale.not_found", "sale", id, "")
}

func errNotATableBill(saleID string) *connect.Error {
	return tableErr(connect.CodeFailedPrecondition, "table.not_a_table_bill", &posifacev1.TableServiceErr{
		Error: &posifacev1.TableServiceErr_NotATableBill{NotATableBill: &posifacev1.NotATableBillErr{SaleId: saleID}},
	})
}

func errSaleNotDraft(sl *model.Sale) *connect.Error {
	saleNo := ""
	if sl.SaleNo != nil {
		saleNo = *sl.SaleNo
	}
	return errs.New(connect.CodeFailedPrecondition, "sale.not_draft", &posifacev1.SaleServiceErr{
		Error: &posifacev1.SaleServiceErr_NotDraft{NotDraft: &posifacev1.SaleNotDraftErr{SaleId: sl.ID, SaleNo: saleNo, Status: sl.Status}},
	})
}

func errBillPartPaid(paid int64, parts int32) *connect.Error {
	return errs.New(connect.CodeFailedPrecondition, "sale.bill_part_paid", &posifacev1.SaleServiceErr{
		Error: &posifacev1.SaleServiceErr_BillPartPaid{BillPartPaid: &posifacev1.BillPartPaidErr{PaidParts: int32(paid), SplitParts: parts}},
	})
}

func errCartEmpty() *connect.Error {
	return errs.New(connect.CodeFailedPrecondition, "sale.cart_empty", &posifacev1.SaleServiceErr{
		Error: &posifacev1.SaleServiceErr_CartEmpty{CartEmpty: &posifacev1.CartEmptyErr{}},
	})
}

func errTableNotOpen(t *model.DiningTable) *connect.Error {
	return tableErr(connect.CodeFailedPrecondition, "table.not_open", &posifacev1.TableServiceErr{
		Error: &posifacev1.TableServiceErr_NotOpen{NotOpen: &posifacev1.TableNotOpenErr{TableId: t.ID, TableName: t.Name}},
	})
}

func errSameTable(tx *gorm.DB, wh, id string) *connect.Error {
	var t model.DiningTable
	_ = tx.Select("id", "name").Where("id = ? AND warehouse_id = ?", id, wh).Limit(1).Find(&t).Error
	return tableErr(connect.CodeInvalidArgument, "table.same_table", &posifacev1.TableServiceErr{
		Error: &posifacev1.TableServiceErr_SameTable{SameTable: &posifacev1.SameTableErr{TableId: id, TableName: t.Name}},
	})
}

func errSplitEqualSet(sl *model.Sale) *connect.Error {
	return tableErr(connect.CodeFailedPrecondition, "table.split_equal_set", &posifacev1.TableServiceErr{
		Error: &posifacev1.TableServiceErr_SplitEqualSet{SplitEqualSet: &posifacev1.SplitEqualSetErr{SaleId: sl.ID, BillLabel: sl.BillLabel, SplitParts: sl.SplitParts}},
	})
}

// productNameOf is best-effort ("" when the row is not there).
func productNameOf(tx *gorm.DB, id string) string {
	var p model.Product
	_ = tx.Select("id", "name").Where("id = ?", id).Limit(1).Find(&p).Error
	return p.Name
}
