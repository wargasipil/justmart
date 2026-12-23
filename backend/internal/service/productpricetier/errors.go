package productpricetier

import (
	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// The grosir tier service's typed errors (docs/errors.md, card E3).

// errTierTaken names the tier that already starts at this quantity
// (tierID "" when a race lost the pre-check).
func errTierTaken(db *gorm.DB, unitID string, minQty int32, tierID string) *connect.Error {
	var u model.ProductUnit
	_ = db.Select("id", "product_id", "name").Where("id = ?", unitID).Limit(1).Find(&u).Error
	var price int64
	if tierID != "" {
		var t model.ProductPriceTier
		_ = db.Select("id", "price").Where("id = ?", tierID).Limit(1).Find(&t).Error
		price = t.Price
	}
	return errs.New(connect.CodeAlreadyExists, "product_price_tier.tier_taken", &inventoryifacev1.ProductPriceTierServiceErr{
		Error: &inventoryifacev1.ProductPriceTierServiceErr_TierTaken{TierTaken: &inventoryifacev1.TierTakenErr{
			TierId: tierID, ProductName: common.ProductNameOf(db, u.ProductID), UnitName: u.Name, MinQty: minQty, TierPrice: price,
		}},
	})
}
