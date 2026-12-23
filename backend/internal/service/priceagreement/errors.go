package priceagreement

import (
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// The price-agreement service's typed errors (docs/errors.md, card E3).

func agreementErr(code connect.Code, token string, e *inventoryifacev1.PriceAgreementServiceErr) *connect.Error {
	return errs.New(code, token, e)
}

// errExists names the supplier, product and unit the active agreement is for
// (agreementID = the one that holds the slot, "" when unknown).
func errExists(db *gorm.DB, supplierID, productID, unitID, agreementID string) *connect.Error {
	var sup model.Supplier
	_ = db.Select("id", "name").Where("id = ?", supplierID).Limit(1).Find(&sup).Error
	var u model.ProductUnit
	_ = db.Select("id", "name").Where("id = ?", unitID).Limit(1).Find(&u).Error
	return agreementErr(connect.CodeAlreadyExists, "price_agreement.exists", &inventoryifacev1.PriceAgreementServiceErr{
		Error: &inventoryifacev1.PriceAgreementServiceErr_Exists{Exists: &inventoryifacev1.AgreementExistsErr{
			AgreementId: agreementID, SupplierName: sup.Name, ProductId: productID,
			ProductName: common.ProductNameOf(db, productID), UnitName: u.Name,
		}},
	})
}

// activeHolder is the id of the ACTIVE agreement holding (supplier, product,
// unit), excluding excludeID; "" when the slot is free.
func activeHolder(db *gorm.DB, supplierID, productID, unitID, excludeID string) (string, error) {
	q := db.Model(&model.PriceAgreement{}).Select("id").
		Where("supplier_id = ? AND product_id = ? AND product_unit_id = ? AND active", supplierID, productID, unitID)
	if excludeID != "" {
		q = q.Where("id <> ?", excludeID)
	}
	var ids []string
	if err := q.Limit(1).Pluck("id", &ids).Error; err != nil {
		return "", err
	}
	if len(ids) == 0 {
		return "", nil
	}
	return ids[0], nil
}

func errDatesInvalid(from, until *time.Time) *connect.Error {
	return agreementErr(connect.CodeInvalidArgument, "price_agreement.bad_dates", &inventoryifacev1.PriceAgreementServiceErr{
		Error: &inventoryifacev1.PriceAgreementServiceErr_DatesInvalid{DatesInvalid: &inventoryifacev1.AgreementDatesInvalidErr{
			ValidFromUnix: localDay(from), ValidUntilUnix: localDay(until),
		}},
	})
}

// localDay: a calendar day's shop-local midnight (docs/errors.md *_unix).
func localDay(t *time.Time) int64 {
	if t == nil {
		return 0
	}
	return time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.Local).Unix()
}

func errSupplierMissing(id string) *connect.Error {
	return errs.Common(connect.CodeFailedPrecondition, "price_agreement.supplier_missing", &errorifacev1.CommonErr{
		Error: &errorifacev1.CommonErr_NotFound{NotFound: &errorifacev1.NotFoundErr{Entity: "supplier", Id: id}},
	})
}

func errProductMissing(id string) *connect.Error {
	return errs.Common(connect.CodeFailedPrecondition, "price_agreement.product_missing", &errorifacev1.CommonErr{
		Error: &errorifacev1.CommonErr_NotFound{NotFound: &errorifacev1.NotFoundErr{Entity: "product", Id: id}},
	})
}
