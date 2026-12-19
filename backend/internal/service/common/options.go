package common

import (
	"context"

	"gorm.io/gorm"

	"github.com/justmart/backend/internal/model"
)

// Menu options (card R6, migration 00079): shared reads. Options exist only
// in a restaurant; a shop whose type changed keeps the rows, but nothing
// reads them there (OptionsActive), the same posture as the service charge.

// MaxNoteLen bounds a sale line's kitchen note (characters).
const MaxNoteLen = 140

// OptionsActive reports whether this shop reads menu options (a restaurant).
func OptionsActive(ctx context.Context, db *gorm.DB) bool {
	return IsRestaurant(ctx, db)
}

// OptionGroupCounts: how many option groups each product has.
func OptionGroupCounts(db *gorm.DB, productIDs []string) (map[string]int32, error) {
	out := map[string]int32{}
	if len(productIDs) == 0 {
		return out, nil
	}
	type row struct {
		ProductID string
		N         int32
	}
	var rows []row
	if err := db.Model(&model.MenuOptionGroup{}).
		Select("product_id, COUNT(*) AS n").
		Where("product_id IN ?", productIDs).
		Group("product_id").Scan(&rows).Error; err != nil {
		return nil, err
	}
	for _, r := range rows {
		out[r.ProductID] = r.N
	}
	return out, nil
}

// OptionIngredientsFor: each option's ingredient lines, in order.
func OptionIngredientsFor(db *gorm.DB, optionIDs []string) (map[string][]model.MenuOptionIngredient, error) {
	out := map[string][]model.MenuOptionIngredient{}
	if len(optionIDs) == 0 {
		return out, nil
	}
	var rows []model.MenuOptionIngredient
	if err := db.Where("option_id IN ?", optionIDs).Order("sort_order, id").Find(&rows).Error; err != nil {
		return nil, err
	}
	for _, r := range rows {
		out[r.OptionID] = append(out[r.OptionID], r)
	}
	return out, nil
}
