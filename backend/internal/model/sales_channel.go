package model

import "time"

// SalesChannel is an ojol channel of an outlet (Saluran penjualan, card R9):
// GoFood, GrabFood, ShopeeFood or the shop's own. Orders are typed in by hand
// at the Kasir; no platform API.
type SalesChannel struct {
	ID            string    `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	WarehouseID   string    `gorm:"not null;type:uuid;column:warehouse_id"`
	Name          string    `gorm:"not null"`
	SortOrder     int32     `gorm:"not null;default:0;column:sort_order"`
	MarkupBP      int32     `gorm:"not null;default:0;column:markup_bp"`
	RoundTo       int64     `gorm:"not null;default:500;column:round_to"`
	CommissionBP  int32     `gorm:"not null;default:0;column:commission_bp"`
	CommissionFee int64     `gorm:"not null;default:0;column:commission_fee"`
	AccountID     *string   `gorm:"type:uuid;column:account_id"`
	Enabled       bool      `gorm:"not null;default:true"`
	Active        bool      `gorm:"not null;default:true"`
	CreatedAt     time.Time `gorm:"not null"`
	UpdatedAt     time.Time `gorm:"not null"`
}

func (SalesChannel) TableName() string { return "sales_channels" }

// SalesChannelPrice is a menu item's own price on a channel, per BASE unit
// (no row = the channel's markup over the Kasir price).
type SalesChannelPrice struct {
	ChannelID string    `gorm:"primaryKey;type:uuid;column:channel_id"`
	ProductID string    `gorm:"primaryKey;type:uuid;column:product_id"`
	Price     int64     `gorm:"not null"`
	UpdatedAt time.Time `gorm:"not null"`
}

func (SalesChannelPrice) TableName() string { return "sales_channel_prices" }
