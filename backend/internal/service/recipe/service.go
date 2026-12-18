// Package recipe implements inventory_iface.v1.RecipeService (card R2): the
// recipe engine's catalog side. The sale side (CompleteSale drawing the
// ingredients, deficit lots) lives in service/sale and service/common.
//
// One RPC per file; helpers.go holds the costing and the shared rules.
package recipe

import "gorm.io/gorm"

type RecipeService struct {
	db *gorm.DB
}

func NewRecipeService(db *gorm.DB) *RecipeService {
	return &RecipeService{db: db}
}
