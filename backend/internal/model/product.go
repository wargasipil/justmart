package model

import "time"

type Product struct {
	ID                   string `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	SKU                  string `gorm:"uniqueIndex;not null;column:sku"`
	Name                 string `gorm:"not null"`
	Unit                 string `gorm:"not null"`
	UnitPrice            int64  `gorm:"not null;column:unit_price"`
	PrescriptionRequired bool   `gorm:"not null;default:false;column:prescription_required"`
	Active               bool   `gorm:"not null;default:true"`
	// Who MADE this product ("pabrik"). Pointer because the column is nullable
	// and NULL is the normal state — a product has a manufacturer only once
	// someone records one. Stored as *string so "" and "unset" stay distinct:
	// UpdateProduct writes NULL to CLEAR the link, and a non-pointer field
	// would make that indistinguishable from "leave it alone".
	ManufacturerID *string `gorm:"column:manufacturer_id"`
	// The category (group or sub-category) this product sits in. Nullable for
	// the same reason as ManufacturerID: NULL = not categorized.
	CategoryID *string `gorm:"column:category_id"`
	// Denormalized "has a picture, and how fresh" marker. NULL = none. The bytes
	// live in ProductImage; this is what every product read carries instead.
	ImageUpdatedAt *time.Time `gorm:"column:image_updated_at"`
	// How the Receive dialog pre-fills a new lot's expiry: MANUAL | MONTHS |
	// NONE (common.ExpiryDefault*). Stored only — the frontend computes the
	// date. ExpiryDefaultMonths is > 0 only for MONTHS.
	ExpiryDefault       string `gorm:"not null;default:MANUAL;column:expiry_default"`
	ExpiryDefaultMonths int32  `gorm:"not null;default:0;column:expiry_default_months"`
	// What the product is for: ITEM (sold at the till) or INGREDIENT (bahan
	// baku: stocked, never sold). common.ProductKind*; migration 00075.
	ProductKind string `gorm:"not null;default:ITEM;column:product_kind"`
	// Stock minimum, base units (0 = none); migration 00076.
	MinStock int64 `gorm:"not null;default:0;column:min_stock"`
	// Ketersediaan (00076): marked sold out by hand, and the days (bitmask,
	// bit 0 = Monday, 0 = every day) and local hours ("HH:MM", "" = open) the
	// item is sold. common.SellableNow reads them.
	SoldOut   bool   `gorm:"not null;default:false;column:sold_out"`
	SellDays  int32  `gorm:"not null;default:0;column:sell_days"`
	SellFrom  string `gorm:"not null;default:'';column:sell_from"`
	SellUntil string `gorm:"not null;default:'';column:sell_until"`
	CreatedAt   time.Time
	UpdatedAt   time.Time
}

func (Product) TableName() string { return "products" }

// ProductImage holds the two renditions of a product's picture. Separate from
// `products` on purpose — see migration 00051. ImageData is the bounded
// original; ThumbData is the small square the list/POS surfaces read.
type ProductImage struct {
	ProductID   string `gorm:"primaryKey;column:product_id"`
	ContentType string `gorm:"not null"`
	ImageData   []byte `gorm:"not null"`
	ThumbData   []byte `gorm:"not null"`
	UpdatedAt   time.Time
}

func (ProductImage) TableName() string { return "product_images" }
