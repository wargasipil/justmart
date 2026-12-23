package productpricetier

import (
	"context"
	"errors"
	"strings"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// minTierQty is the smallest allowed threshold. A tier at 0 or 1 would just be
// the unit's sell_price, and since sale_items.tier_min_qty = 0 is the "no
// grosir" flag, allowing it would let one bad row silently suppress every
// automatic product discount for that product. Mirrored by a DB CHECK.
const minTierQty = 2

// lockProduct serializes a product's tier writes on its product row, the same
// mutex UpdateProduct takes for the unit-price versioning. Without it two
// concurrent edits can both close the open history row and both insert a new
// one, colliding on product_tier_prices_open_idx. No-op on SQLite (single-writer
// pool).
func lockProduct(tx *gorm.DB, productID string) error {
	return common.RowLock(tx).Where("id = ?", productID).First(&model.Product{}).Error
}

// wrapTxError passes a token/connect error from inside a transaction through
// unchanged (the frontend maps those to a field) and wraps anything else as
// Internal.
func wrapTxError(err error) error {
	var ce *connect.Error
	if errors.As(err, &ce) {
		return err
	}
	return connect.NewError(connect.CodeInternal, err)
}

// The rung versioning itself lives in common (CloseTierRung / RecordTierPrice)
// because the `discount-to-grosir` CLI creates tiers too and must open their
// history the same way.

func (s *ProductPriceTierService) load(ctx context.Context, id string) (*model.ProductPriceTier, error) {
	if strings.TrimSpace(id) == "" {
		return nil, errs.Required("product_price_tier.id_required", "id")
	}
	var t model.ProductPriceTier
	err := s.db.WithContext(ctx).Where("id = ?", id).First(&t).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, errs.NotFound("product_price_tier.not_found", "product_price_tier", id, "")
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &t, nil
}

func toProto(t *model.ProductPriceTier) *inventoryifacev1.ProductPriceTier {
	factor := t.UnitFactor
	if factor < 1 {
		factor = 1
	}
	return &inventoryifacev1.ProductPriceTier{
		Id:            t.ID,
		ProductId:     t.ProductID,
		ProductUnitId: t.ProductUnitID,
		UnitName:      t.UnitName,
		UnitFactor:    factor,
		MinQty:        t.MinQty,
		Price:         t.Price,
		CreatedAt:     t.CreatedAt.Unix(),
	}
}

// resolveTierUnit resolves the unit this tier prices. Unlike the discount
// domain's optional threshold unit, this is REQUIRED — a tier is a price for one
// specific unit, so there is no "" = base shorthand. The unit must belong to the
// product and be active.
func resolveTierUnit(ctx context.Context, db *gorm.DB, productID, unitID string) (*model.ProductUnit, error) {
	unitID = strings.TrimSpace(unitID)
	if unitID == "" {
		return nil, errs.Common(connect.CodeFailedPrecondition, "product_price_tier.unit_invalid", &errorifacev1.CommonErr{
			Error: &errorifacev1.CommonErr_InvalidField{InvalidField: &errorifacev1.InvalidFieldErr{Field: "product_unit_id", Rule: "required"}},
		})
	}
	var u model.ProductUnit
	err := db.WithContext(ctx).
		Where("id = ? AND product_id = ? AND active", unitID, productID).First(&u).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, errs.Common(connect.CodeFailedPrecondition, "product_price_tier.unit_invalid", &errorifacev1.CommonErr{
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

// validateTier checks the threshold and price. The tier price is NOT compared to
// the unit's sell_price here: sell_price legitimately moves later, so a tier that
// is currently not cheaper is stored and simply never applied at POS.
func validateTier(minQty int32, price int64) error {
	if minQty < minTierQty {
		return errs.Min("product_price_tier.min_qty_invalid", "min_qty", minTierQty)
	}
	if price < 0 {
		return errs.Min("product_price_tier.price_invalid", "price", 0)
	}
	return nil
}

func productExists(db *gorm.DB, productID string) error {
	if strings.TrimSpace(productID) == "" {
		return errs.Required("product_price_tier.product_missing", "product_id")
	}
	ok, err := common.ExistsBy(db, &model.Product{}, "id = ?", productID)
	if err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	if !ok {
		return errs.Common(connect.CodeFailedPrecondition, "product_price_tier.product_missing", &errorifacev1.CommonErr{
			Error: &errorifacev1.CommonErr_NotFound{NotFound: &errorifacev1.NotFoundErr{Entity: "product", Id: productID}},
		})
	}
	return nil
}

// assertTierFree pre-checks the (product_unit_id, min_qty) unique index so the
// caller gets a specific token instead of a raw constraint violation. excludeID
// lets Update skip its own row. The unique index backstops the race with the
// same token.
func assertTierFree(db *gorm.DB, unitID string, minQty int32, excludeID string) error {
	q := db.Model(&model.ProductPriceTier{}).
		Where("product_unit_id = ? AND min_qty = ?", unitID, minQty)
	if excludeID != "" {
		q = q.Where("id <> ?", excludeID)
	}
	var ids []string
	if err := q.Limit(1).Pluck("id", &ids).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	if len(ids) > 0 {
		return errTierTaken(db, unitID, minQty, ids[0])
	}
	return nil
}
