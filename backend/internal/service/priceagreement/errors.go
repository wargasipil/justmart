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

// activeHolder is the id of an ACTIVE agreement for (supplier, product, unit)
// whose dates OVERLAP [from, until] (nil = open-ended on that side),
// excluding excludeID; "" when none does. Since card BF2 (v2.1.1) several
// active agreements may exist for one supplier, product and unit as long as
// their date ranges do not overlap (next year's price entered early), so at
// most one is in force on any day.
func activeHolder(db *gorm.DB, supplierID, productID, unitID, excludeID string, from, until *time.Time) (string, error) {
	q := db.Model(&model.PriceAgreement{}).Select("id", "valid_from", "valid_until").
		Where("supplier_id = ? AND product_id = ? AND product_unit_id = ? AND active", supplierID, productID, unitID)
	if excludeID != "" {
		q = q.Where("id <> ?", excludeID)
	}
	var rows []model.PriceAgreement
	if err := q.Order("id").Find(&rows).Error; err != nil {
		return "", err
	}
	for _, r := range rows {
		if datesOverlap(r.ValidFrom, r.ValidUntil, from, until) {
			return r.ID, nil
		}
	}
	return "", nil
}

// datesOverlap: two day ranges, nil = open on that side, both ends inclusive.
// Compared as calendar days (YYYY-MM-DD), so the stored clock time and zone
// never matter.
func datesOverlap(aFrom, aUntil, bFrom, bUntil *time.Time) bool {
	day := func(t *time.Time) string {
		if t == nil {
			return ""
		}
		return t.Format("2006-01-02")
	}
	// a starts after b ends, or b starts after a ends = no overlap.
	if aFrom != nil && bUntil != nil && day(aFrom) > day(bUntil) {
		return false
	}
	if bFrom != nil && aUntil != nil && day(bFrom) > day(aUntil) {
		return false
	}
	return true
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
