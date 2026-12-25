package batch

import (
	"sort"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// The batch service's typed errors (docs/errors.md, card E3): the token stays
// the Connect message (what the old screens at /lama map) and the detail is a
// BatchServiceErr case, or a CommonErr for the errors every service has.

func batchErr(code connect.Code, token string, e *inventoryifacev1.BatchServiceErr) *connect.Error {
	return errs.New(code, token, e)
}

func errBatchNotFound(id string) *connect.Error {
	return errs.NotFound("batch.not_found", "batch", id, "")
}

// errDate: a date field that is not YYYY-MM-DD.
func errDate(token, field, value string) *connect.Error {
	return errs.Invalid(token, &errorifacev1.InvalidFieldErr{Field: field, Rule: "date", Value: value})
}

func errExpiryRequired(db *gorm.DB, productID string) *connect.Error {
	return batchErr(connect.CodeFailedPrecondition, "batch.expiry_required", &inventoryifacev1.BatchServiceErr{
		Error: &inventoryifacev1.BatchServiceErr_ExpiryRequired{ExpiryRequired: &inventoryifacev1.ExpiryRequiredErr{
			ProductId: productID, ProductName: common.ProductNameOf(db, productID),
		}},
	})
}

// errExpiryPast: a new lot whose expiry is already before today (a pharmacy
// refuses it, like Terima barang's purchasing.expiry_past).
func errExpiryPast(db *gorm.DB, productID string, expiry time.Time) *connect.Error {
	return batchErr(connect.CodeFailedPrecondition, "batch.expiry_past", &inventoryifacev1.BatchServiceErr{
		Error: &inventoryifacev1.BatchServiceErr_ExpiryPast{ExpiryPast: &inventoryifacev1.BatchExpiryPastErr{
			ProductId: productID, ProductName: common.ProductNameOf(db, productID), ExpiryUnix: expiry.Unix(),
		}},
	})
}

func errExpiryUnchanged(db *gorm.DB, b *model.Batch) *connect.Error {
	return batchErr(connect.CodeInvalidArgument, "batch.expiry_unchanged", &inventoryifacev1.BatchServiceErr{
		Error: &inventoryifacev1.BatchServiceErr_ExpiryUnchanged{ExpiryUnchanged: &inventoryifacev1.ExpiryUnchangedErr{
			BatchId: b.ID, BatchNumber: b.BatchNumber, ProductName: common.ProductNameOf(db, b.ProductID),
			ExpiryUnix: b.ExpiryDate.Unix(),
		}},
	})
}

func errQtyNotWholeUnits(db *gorm.DB, u *model.ProductUnit, qty int64) *connect.Error {
	return batchErr(connect.CodeInvalidArgument, "batch.qty_not_whole_units", &inventoryifacev1.BatchServiceErr{
		Error: &inventoryifacev1.BatchServiceErr_QtyNotWholeUnits{QtyNotWholeUnits: &inventoryifacev1.QtyNotWholeUnitsErr{
			ProductName: common.ProductNameOf(db, u.ProductID), UnitName: u.Name, Factor: u.Factor,
			Quantity: qty, BaseUnitName: common.BaseUnitNameOf(db, u.ProductID),
		}},
	})
}

func errSortInvalid(value string) *connect.Error {
	allowed := make([]string, 0, len(listBatchesSortColumns))
	for k := range listBatchesSortColumns {
		allowed = append(allowed, k)
	}
	sort.Strings(allowed)
	return errs.Invalid("batch.sort_invalid", &errorifacev1.InvalidFieldErr{
		Field: "sort_by", Rule: "allowed", Allowed: allowed, Value: value,
	})
}

// Import rows (ImportStock): each refusal names what the file said.

func errImportSkuNotFound(sku string) *connect.Error {
	return batchErr(connect.CodeNotFound, "batch.import_sku_not_found", &inventoryifacev1.BatchServiceErr{
		Error: &inventoryifacev1.BatchServiceErr_SkuNotFound{SkuNotFound: &inventoryifacev1.SkuNotFoundErr{Sku: sku}},
	})
}

func errImportUnitNotFound(sku string, p *model.Product, unit string) *connect.Error {
	return batchErr(connect.CodeNotFound, "batch.import_unit_not_found", &inventoryifacev1.BatchServiceErr{
		Error: &inventoryifacev1.BatchServiceErr_ImportUnitNotFound{ImportUnitNotFound: &inventoryifacev1.ImportUnitNotFoundErr{
			Sku: sku, ProductName: p.Name, UnitName: unit,
		}},
	})
}

func errImportManufacturerNotFound(code string) *connect.Error {
	return batchErr(connect.CodeNotFound, "batch.import_manufacturer_not_found", &inventoryifacev1.BatchServiceErr{
		Error: &inventoryifacev1.BatchServiceErr_ManufacturerCodeNotFound{ManufacturerCodeNotFound: &inventoryifacev1.ManufacturerCodeNotFoundErr{Code: code}},
	})
}
