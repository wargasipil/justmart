package model

import "time"

// Category ("kategori") groups the catalog: a group (ParentID nil) or a
// sub-category under one (two levels only; see migration 00070).
// PrescriptionOnly is descriptive and never overrides a product's own
// prescription_required.
type Category struct {
	ID               string  `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	Name             string  `gorm:"not null"`
	ParentID         *string `gorm:"column:parent_id"`
	Note             string  `gorm:"not null;default:''"`
	PrescriptionOnly bool    `gorm:"not null;default:false;column:prescription_only"`
	Active           bool    `gorm:"not null;default:true"`
	// Food cost target, basis points of the selling price (00076); 0 = none.
	FoodCostTargetBP int32 `gorm:"not null;default:0;column:food_cost_target_bp"`
	CreatedBy        *string `gorm:"column:created_by"`
	CreatedAt        time.Time
	UpdatedAt        time.Time
}

func (Category) TableName() string { return "categories" }
