package common

import (
	"errors"

	"gorm.io/gorm"

	"github.com/justmart/backend/internal/model"
)

// Saluran penjualan (card R9): ojol channels typed in by hand. The pricing
// and commission rules live here so the sale, the channel service and the
// tests share one arithmetic.

// RoundToChoices are the rupiah a channel price may round to (Bulatkan ke).
var RoundToChoices = []int64{1, 100, 500, 1000}

// MaxChannelMarkupBP caps a channel's markup (+200%).
const MaxChannelMarkupBP = 20000

// ChannelPrice is price on a channel with markupBP over the Kasir price,
// rounded half up to roundTo rupiah. A markup of 0 keeps the Kasir price as
// it is (no rounding): "same price as the till" must not move it.
func ChannelPrice(price int64, markupBP int32, roundTo int64) int64 {
	if markupBP <= 0 || price <= 0 {
		return price
	}
	if roundTo < 1 {
		roundTo = 1
	}
	// price × (10000 + bp) / 10000 / roundTo, half up once, × roundTo.
	num := price * int64(10000+markupBP)
	den := int64(10000) * roundTo
	return ((num + den/2) / den) * roundTo
}

// ChannelCommission is what the platform keeps of an order: commissionBP of
// its total (half up) plus the fixed fee per order, never more than the total.
func ChannelCommission(total int64, commissionBP int32, fee int64) int64 {
	if total <= 0 {
		return 0
	}
	c := (total*int64(commissionBP)+5000)/10000 + fee
	if c > total {
		c = total
	}
	if c < 0 {
		c = 0
	}
	return c
}

// SaleChannel is the channel of a DRAFT sale (nil when it has none).
func SaleChannel(db *gorm.DB, sale *model.Sale) (*model.SalesChannel, error) {
	if sale == nil || Deref(sale.ChannelID) == "" {
		return nil, nil
	}
	var ch model.SalesChannel
	err := db.Where("id = ?", *sale.ChannelID).First(&ch).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &ch, nil
}

// ChannelOwnPrice is a product's own price on a channel per BASE unit (0 =
// none: the markup applies).
func ChannelOwnPrice(db *gorm.DB, channelID, productID string) (int64, error) {
	var row model.SalesChannelPrice
	err := db.Where("channel_id = ? AND product_id = ?", channelID, productID).Limit(1).Find(&row).Error
	return row.Price, err
}
