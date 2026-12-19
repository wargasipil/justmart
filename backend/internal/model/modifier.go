package model

import "time"

// Menu options (card R6, migration 00079): the groups a guest picks from for a
// dish at the till. Restaurant only; read with the product's ITEM kind.

// MenuOptionGroup is one group of a dish ("Level pedas", "Tambahan").
type MenuOptionGroup struct {
	ID        string `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	ProductID string `gorm:"not null;type:uuid;column:product_id"`
	Name      string `gorm:"not null"`
	Required  bool   `gorm:"not null;default:false"`
	MaxSelect int32  `gorm:"not null;default:1;column:max_select"`
	SortOrder int32  `gorm:"not null;default:0;column:sort_order"`
	CreatedAt time.Time
	UpdatedAt time.Time
}

func (MenuOptionGroup) TableName() string { return "menu_option_groups" }

// MenuOption is one option of a group; PriceDelta is added to one selling unit.
type MenuOption struct {
	ID         string `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	GroupID    string `gorm:"not null;type:uuid;column:group_id"`
	Name       string `gorm:"not null"`
	PriceDelta int64  `gorm:"not null;default:0;column:price_delta"`
	SoldOut    bool   `gorm:"not null;default:false;column:sold_out"`
	IsDefault  bool   `gorm:"not null;default:false;column:is_default"`
	SortOrder  int32  `gorm:"not null;default:0;column:sort_order"`
	CreatedAt  time.Time
	UpdatedAt  time.Time
}

func (MenuOption) TableName() string { return "menu_options" }

// MenuOptionIngredient: an option takes QtyBase base units of
// ComponentProductID per ONE base unit of the dish.
type MenuOptionIngredient struct {
	ID                 string `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	OptionID           string `gorm:"not null;type:uuid;column:option_id"`
	ComponentProductID string `gorm:"not null;type:uuid;column:component_product_id"`
	QtyBase            int64  `gorm:"not null;column:qty_base"`
	SortOrder          int32  `gorm:"not null;default:0;column:sort_order"`
	CreatedAt          time.Time
	UpdatedAt          time.Time
}

func (MenuOptionIngredient) TableName() string { return "menu_option_ingredients" }

// SaleItemOption is an option picked on a sale line, frozen as sold. OptionID
// nil = the option was deleted since (its ingredients are no longer known).
type SaleItemOption struct {
	ID         string  `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	SaleItemID string  `gorm:"not null;type:uuid;column:sale_item_id"`
	OptionID   *string `gorm:"type:uuid;column:option_id"`
	GroupName  string  `gorm:"not null;default:'';column:group_name"`
	Name       string  `gorm:"not null"`
	PriceDelta int64   `gorm:"not null;default:0;column:price_delta"`
	SortOrder  int32   `gorm:"not null;default:0;column:sort_order"`
	CreatedAt  time.Time
}

func (SaleItemOption) TableName() string { return "sale_item_options" }
