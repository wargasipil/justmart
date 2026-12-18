package model

import "time"

// ProductRecipeItem is one recipe line (migration 00076): ProductID (an ITEM)
// takes QtyBase base units of ComponentProductID per ONE base unit sold.
type ProductRecipeItem struct {
	ID                 string `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	ProductID          string `gorm:"not null;type:uuid;column:product_id"`
	ComponentProductID string `gorm:"not null;type:uuid;column:component_product_id"`
	QtyBase            int64  `gorm:"not null;column:qty_base"`
	SortOrder          int32  `gorm:"not null;default:0;column:sort_order"`
	CreatedAt          time.Time
	UpdatedAt          time.Time
}

func (ProductRecipeItem) TableName() string { return "product_recipe_items" }
