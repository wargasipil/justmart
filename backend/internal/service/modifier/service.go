// Package modifier implements inventory_iface.v1.ModifierService (card R6):
// a dish's option groups ("Pilihan"), their options, prices, sold-out flags
// and the options' own ingredients. The sale side (AddItem's picks, the
// options' ingredients drawn at CompleteSale) lives in service/sale.
//
// One RPC per file; helpers.go holds the shared rules and the read model.
package modifier

import "gorm.io/gorm"

type ModifierService struct {
	db *gorm.DB
}

func NewModifierService(db *gorm.DB) *ModifierService {
	return &ModifierService{db: db}
}
