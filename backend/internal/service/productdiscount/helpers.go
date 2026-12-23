package productdiscount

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

const (
	discountFixed   = "FIXED"
	discountPercent = "PERCENT"
)

func (s *ProductDiscountService) load(ctx context.Context, id string) (*model.ProductDiscount, error) {
	if strings.TrimSpace(id) == "" {
		return nil, errs.Required("product_discount.id_required", "id")
	}
	var d model.ProductDiscount
	err := s.db.WithContext(ctx).Where("id = ?", id).First(&d).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, errs.NotFound("product_discount.not_found", "product_discount", id, "")
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &d, nil
}

func toProto(d *model.ProductDiscount) *inventoryifacev1.ProductDiscount {
	out := &inventoryifacev1.ProductDiscount{
		Id:               d.ID,
		ProductId:        d.ProductID,
		DiscountType:     d.DiscountType,
		PerItem:          d.PerItem,
		Value:            d.Value,
		MinQty:           d.MinQty,
		MinQtyUnitName:   d.MinQtyUnitName,
		MinQtyUnitFactor: d.MinQtyUnitFactor,
		ExpiresAt:        dateStr(d.ExpiresAt),
		CreatedAt:        d.CreatedAt.Unix(),
	}
	if d.MinQtyUnitID != nil {
		out.MinQtyUnitId = *d.MinQtyUnitID
	}
	if out.MinQtyUnitFactor < 1 {
		out.MinQtyUnitFactor = 1
	}
	return out
}

// resolveMinQtyUnit resolves the optional threshold unit: "" → base (nil, "", 1);
// otherwise the unit must belong to the product and be active (mirrors the
// priceagreement resolveUnit). Returns (id, name, factor).
func resolveMinQtyUnit(ctx context.Context, db *gorm.DB, productID, unitID string) (*string, string, int64, error) {
	unitID = strings.TrimSpace(unitID)
	if unitID == "" {
		return nil, "", 1, nil
	}
	var u model.ProductUnit
	err := db.WithContext(ctx).
		Where("id = ? AND product_id = ? AND active", unitID, productID).First(&u).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, "", 0, errs.Common(connect.CodeFailedPrecondition, "product_discount.unit_invalid", &errorifacev1.CommonErr{
			Error: &errorifacev1.CommonErr_NotFound{NotFound: &errorifacev1.NotFoundErr{Entity: "unit", Id: unitID}},
		})
	}
	if err != nil {
		return nil, "", 0, connect.NewError(connect.CodeInternal, err)
	}
	if u.Factor < 1 {
		u.Factor = 1
	}
	id := u.ID
	return &id, u.Name, u.Factor, nil
}

// validateDiscount checks the type/value/min-qty and returns the normalized type
// ("" → PERCENT). value is minor units when FIXED, basis points when PERCENT.
func validateDiscount(discType string, value int64, minQty int32) (string, error) {
	if value < 0 {
		return "", errs.Min("product_discount.value_invalid", "value", 0)
	}
	if minQty < 0 {
		return "", errs.Min("product_discount.threshold_invalid", "min_qty", 0)
	}
	t := strings.TrimSpace(discType)
	if t == "" {
		t = discountPercent
	}
	switch t {
	case discountFixed:
	case discountPercent:
		if value > 10000 { // > 100.00% (the form asks a percentage)
			return "", errs.Invalid("product_discount.value_invalid", &errorifacev1.InvalidFieldErr{
				Field: "value", Rule: "range", Min: 0, Max: 100,
			})
		}
	default:
		return "", errs.Invalid("product_discount.type_invalid", &errorifacev1.InvalidFieldErr{
			Field: "discount_type", Rule: "allowed", Allowed: []string{discountFixed, discountPercent}, Value: t,
		})
	}
	return t, nil
}

func productExists(db *gorm.DB, productID string) error {
	if strings.TrimSpace(productID) == "" {
		return errs.Required("product_discount.product_missing", "product_id")
	}
	ok, err := common.ExistsBy(db, &model.Product{}, "id = ?", productID)
	if err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	if !ok {
		return errs.Common(connect.CodeFailedPrecondition, "product_discount.product_missing", &errorifacev1.CommonErr{
			Error: &errorifacev1.CommonErr_NotFound{NotFound: &errorifacev1.NotFoundErr{Entity: "product", Id: productID}},
		})
	}
	return nil
}

func dateStr(t *time.Time) string {
	if t == nil || t.IsZero() {
		return ""
	}
	return t.Format(common.DateLayout)
}

// parseExpiry turns a "YYYY-MM-DD" string into a *time.Time ("" → nil), emitting
// product_discount.bad_expiry on a parse failure.
func parseExpiry(s string) (*time.Time, error) {
	s = strings.TrimSpace(s)
	if s == "" {
		return nil, nil
	}
	t, err := time.Parse(common.DateLayout, s)
	if err != nil {
		return nil, errs.Invalid("product_discount.bad_expiry", &errorifacev1.InvalidFieldErr{Field: "expires_at", Rule: "date", Value: s})
	}
	return &t, nil
}
