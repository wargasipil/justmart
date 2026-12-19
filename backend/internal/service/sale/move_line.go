package sale

import (
	"connectrpc.com/connect"
	"gorm.io/gorm"

	"github.com/justmart/backend/internal/model"
)

// MoveLine moves moveQty portions of a DRAFT line to another DRAFT bill
// (Meja, card R7: Pisah bill per menu or per portion, Gabung meja). The whole
// line moves as is (its options with it); part of it becomes a new line on
// the target with the same price, picks and note, each side's grosir tier and
// discount re-resolved for its own qty. What the kitchen already had moves
// first (fired_qty), so nothing is ticketed twice. The caller recomputes both
// bills' totals.
func MoveLine(tx *gorm.DB, item model.SaleItem, moveQty int32, toSaleID string) error {
	if moveQty >= item.Qty {
		return tx.Model(&model.SaleItem{}).Where("id = ?", item.ID).Update("sale_id", toSaleID).Error
	}
	firedMove := moveQty
	if item.FiredQty < firedMove {
		firedMove = item.FiredQty
	}
	var opts []model.SaleItemOption
	if err := tx.Where("sale_item_id = ?", item.ID).Find(&opts).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	moved := item
	moved.ID = ""
	moved.SaleID = toSaleID
	moved.FiredQty = firedMove
	moved.Options = nil
	if err := reline(tx, &moved, moveQty); err != nil {
		return err
	}
	if err := tx.Create(&moved).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	for _, o := range opts {
		o.ID = ""
		o.SaleItemID = moved.ID
		if err := tx.Create(&o).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
	}
	item.FiredQty -= firedMove
	item.Options = nil
	if err := reline(tx, &item, item.Qty-moveQty); err != nil {
		return err
	}
	return tx.Save(&item).Error
}

// reline sets a line's qty and re-resolves what follows from it (base qty,
// grosir tier, line discount), as SetItemQuantity does.
func reline(tx *gorm.DB, item *model.SaleItem, qty int32) error {
	factor := item.UnitFactor
	if factor < 1 {
		factor = 1
	}
	item.Qty = qty
	item.BaseQty = qty * int32(factor)
	if err := applyTierPrice(tx, item); err != nil {
		return err
	}
	return recomputeLine(tx, item)
}
