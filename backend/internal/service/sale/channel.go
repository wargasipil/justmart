package sale

import (
	"connectrpc.com/connect"
	"gorm.io/gorm"

	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// Saluran penjualan (card R9): an ojol order with a channel (GoFood ...) is
// priced for it. A line's list price is the menu item's own price on the
// channel (per base unit x the selling unit's factor), else the Kasir price +
// the channel's markup rounded to its round_to; its options' price takes the
// same markup. Such a line takes no grosir tier and no automatic product
// discount (applyTierPrice / recomputeLine read ChannelPriced): the platform's
// menu price is the price.

// ChannelPaidByPlatformToken refuses paying an ojol order with a channel at
// the till (tenders, Tempo): the platform pays it.
const ChannelPaidByPlatformToken = "sale.channel_paid_by_platform"

// priceForChannel sets item's list price and options price from the Kasir
// prices (unitPrice per selling unit, optionsBase = the picks' price per
// selling unit) for ch (nil = the Kasir prices as they are).
func priceForChannel(tx *gorm.DB, ch *model.SalesChannel, item *model.SaleItem, unitPrice, optionsBase int64) error {
	item.ChannelPriced = ch != nil
	if ch == nil {
		item.ListPriceSnapshot = unitPrice
		item.OptionsPrice = optionsBase
		return nil
	}
	own, err := common.ChannelOwnPrice(tx, ch.ID, item.ProductID)
	if err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	factor := item.UnitFactor
	if factor < 1 {
		factor = 1
	}
	if own > 0 {
		item.ListPriceSnapshot = own * factor
	} else {
		item.ListPriceSnapshot = common.ChannelPrice(unitPrice, ch.MarkupBP, ch.RoundTo)
	}
	item.OptionsPrice = channelOptions(ch, optionsBase)
	return nil
}

// channelOptions is the options' price on the channel (ch nil = as is).
func channelOptions(ch *model.SalesChannel, optionsBase int64) int64 {
	if ch == nil {
		return optionsBase
	}
	return common.ChannelPrice(optionsBase, ch.MarkupBP, ch.RoundTo)
}

// repriceLines prices every line of a DRAFT for ch (nil = back to the Kasir
// prices) from the units' current prices and the lines' picks, then the
// sale's totals. A manual line discount stays.
func repriceLines(tx *gorm.DB, sale *model.Sale, ch *model.SalesChannel) error {
	var items []model.SaleItem
	if err := tx.Preload("Options").Where("sale_id = ?", sale.ID).Find(&items).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	for i := range items {
		it := &items[i]
		unitPrice := it.ListPriceSnapshot
		if it.ChannelPriced || ch != nil {
			if it.ProductUnitID != nil {
				var u model.ProductUnit
				if err := tx.Where("id = ?", *it.ProductUnitID).Limit(1).Find(&u).Error; err != nil {
					return connect.NewError(connect.CodeInternal, err)
				}
				if u.ID != "" {
					unitPrice = u.SellPrice
				}
			}
		}
		var optionsBase int64
		for _, o := range it.Options {
			optionsBase += o.PriceDelta
		}
		if err := priceForChannel(tx, ch, it, unitPrice, optionsBase); err != nil {
			return err
		}
		if err := applyTierPrice(tx, it); err != nil {
			return err
		}
		if err := recomputeLine(tx, it); err != nil {
			return err
		}
		if err := tx.Model(&model.SaleItem{}).Where("id = ?", it.ID).Updates(map[string]any{
			"list_price_snapshot": it.ListPriceSnapshot,
			"unit_price_snapshot": it.UnitPriceSnapshot,
			"options_price":       it.OptionsPrice,
			"tier_min_qty":        it.TierMinQty,
			"discount_type":       it.DiscountType,
			"discount_value":      it.DiscountValue,
			"discount_per_item":   it.DiscountPerItem,
			"line_discount":       it.LineDiscount,
			"line_total":          it.LineTotal,
			"channel_priced":      it.ChannelPriced,
		}).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
	}
	return recomputeSaleTotals(tx, sale.ID)
}
