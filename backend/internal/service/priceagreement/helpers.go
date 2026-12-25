package priceagreement

import (
	"context"
	"errors"
	"strings"
	"time"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

func (s *PriceAgreementService) load(ctx context.Context, id string) (*model.PriceAgreement, error) {
	if id == "" {
		return nil, errs.Required("price_agreement.id_required", "id")
	}
	var pa model.PriceAgreement
	err := s.db.WithContext(ctx).Where("id = ?", id).First(&pa).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, errs.NotFound("price_agreement.not_found", "price_agreement", id, "")
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &pa, nil
}

func agreementToProto(p *model.PriceAgreement) *inventoryifacev1.PriceAgreement {
	out := &inventoryifacev1.PriceAgreement{
		Id:            p.ID,
		SupplierId:    p.SupplierID,
		ProductId:     p.ProductID,
		ProductUnitId: p.ProductUnitID,
		UnitName:      p.UnitName,
		UnitFactor:    p.UnitFactor,
		Price:         p.Price,
		ValidFrom:     dateStr(p.ValidFrom),
		ValidUntil:    dateStr(p.ValidUntil),
		Note:          p.Note,
		Active:        p.Active,
		CreatedAt:     p.CreatedAt.Unix(),
	}
	return out
}

func dateStr(t *time.Time) string {
	if t == nil || t.IsZero() {
		return ""
	}
	return t.Format(common.DateLayout)
}

// parseDate turns a "YYYY-MM-DD" string into a *time.Time ("" → nil); field
// names the request field a bad date is reported on.
func parseDate(s, field string) (*time.Time, error) {
	s = strings.TrimSpace(s)
	if s == "" {
		return nil, nil
	}
	t, err := time.Parse(common.DateLayout, s)
	if err != nil {
		return nil, errs.Invalid("price_agreement.date_invalid", &errorifacev1.InvalidFieldErr{Field: field, Rule: "date", Value: s})
	}
	return &t, nil
}

// buildAgreement validates one (product, unit, price, dates) line against the
// given supplier and returns an UNSAVED PriceAgreement (unit_name/unit_factor
// snapshotted, active=true). It checks product/unit required, price, date
// validity, product existence, unit membership, and the existing-active
// duplicate. The caller validates the supplier itself (once) and, for batch
// creates, detects within-request duplicates. Pass a tx as `db` inside a batch
// so its existence/duplicate checks see uncommitted siblings. Shared by both the
// single CreatePriceAgreement and the batch CreatePriceAgreements so validation
// and tokens stay identical.
func buildAgreement(
	ctx context.Context, db *gorm.DB, supplierID, productID, unitID string,
	price int64, validFromStr, validUntilStr, note string,
) (*model.PriceAgreement, error) {
	productID = strings.TrimSpace(productID)
	unitID = strings.TrimSpace(unitID)
	if productID == "" {
		return nil, errs.Required("price_agreement.required", "product_id")
	}
	if unitID == "" {
		return nil, errs.Required("price_agreement.required", "product_unit_id")
	}
	if price < 0 {
		return nil, errs.Min("price_agreement.price_invalid", "price", 0)
	}
	validFrom, err := parseDate(validFromStr, "valid_from")
	if err != nil {
		return nil, err
	}
	validUntil, err := parseDate(validUntilStr, "valid_until")
	if err != nil {
		return nil, err
	}
	if validFrom != nil && validUntil != nil && validUntil.Before(*validFrom) {
		return nil, errDatesInvalid(validFrom, validUntil)
	}
	if ok, e := common.ExistsBy(db, &model.Product{}, "id = ?", productID); e != nil {
		return nil, connect.NewError(connect.CodeInternal, e)
	} else if !ok {
		return nil, errProductMissing(productID)
	}
	unit, err := resolveUnit(ctx, db, productID, unitID)
	if err != nil {
		return nil, err
	}
	// Active agreements of one (supplier, product, unit) may not overlap in
	// dates (card BF2, v2.1.1: next year's price can be entered early). The
	// old unique index is gone (00087), so this check is the rule; two owners
	// saving overlapping agreements in the same instant is the one gap left.
	if holder, e := activeHolder(db, supplierID, productID, unitID, "", validFrom, validUntil); e != nil {
		return nil, connect.NewError(connect.CodeInternal, e)
	} else if holder != "" {
		return nil, errExists(db, supplierID, productID, unitID, holder)
	}
	return &model.PriceAgreement{
		SupplierID:    supplierID,
		ProductID:     productID,
		ProductUnitID: unitID,
		UnitName:      unit.Name,
		UnitFactor:    unit.Factor,
		Price:         price,
		ValidFrom:     validFrom,
		ValidUntil:    validUntil,
		Note:          strings.TrimSpace(note),
		Active:        true,
	}, nil
}

// resolveUnit loads the product_unit, asserting it belongs to the product and is
// active, and returns it (factor floored at 1). Reused by Create/Update to
// snapshot unit_name/unit_factor.
func resolveUnit(ctx context.Context, db *gorm.DB, productID, unitID string) (*model.ProductUnit, error) {
	var u model.ProductUnit
	err := db.WithContext(ctx).
		Where("id = ? AND product_id = ? AND active", unitID, productID).First(&u).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, errs.Common(connect.CodeFailedPrecondition, "price_agreement.unit_missing", &errorifacev1.CommonErr{
			Error: &errorifacev1.CommonErr_NotFound{NotFound: &errorifacev1.NotFoundErr{Entity: "unit", Id: unitID}},
		})
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if u.Factor < 1 {
		u.Factor = 1
	}
	return &u, nil
}
