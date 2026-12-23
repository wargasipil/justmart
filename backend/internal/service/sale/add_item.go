package sale

import (
	"context"
	"errors"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

func (s *SaleService) AddItem(
	ctx context.Context,
	req *connect.Request[posifacev1.AddItemRequest],
) (*connect.Response[posifacev1.AddItemResponse], error) {
	if req.Msg.Qty <= 0 {
		return nil, errs.Min("sale.qty_invalid", "qty", 1)
	}

	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		sale, err := s.draftForWrite(ctx, tx, req.Msg.SaleId)
		if err != nil {
			return err
		}

		// Look up product to snapshot the current price.
		var med model.Product
		if err := tx.Where("id = ?", req.Msg.ProductId).First(&med).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return errs.NotFound("product.not_found", "product", req.Msg.ProductId, "")
			}
			return connect.NewError(connect.CodeInternal, err)
		}
		if !med.Active {
			return errs.Archived("product.archived", "product", med.ID, med.Name)
		}
		// An ingredient (bahan baku) is stocked but never sold at the till.
		if !common.IsSellableKind(med.ProductKind) {
			return saleErr(connect.CodeFailedPrecondition, ProductNotSellableToken, &posifacev1.SaleServiceErr{
				Error: &posifacev1.SaleServiceErr_ProductNotSellable{ProductNotSellable: &posifacev1.ProductNotSellableErr{ProductId: med.ID, ProductName: med.Name}},
			})
		}
		// Ketersediaan (card R2): marked "Habis", or outside its days/hours.
		if med.SoldOut {
			return saleErr(connect.CodeFailedPrecondition, ProductSoldOutToken, &posifacev1.SaleServiceErr{
				Error: &posifacev1.SaleServiceErr_ProductSoldOut{ProductSoldOut: &posifacev1.ProductSoldOutErr{ProductId: med.ID, ProductName: med.Name}},
			})
		}
		if !common.InSellWindow(&med, time.Now()) {
			return saleErr(connect.CodeFailedPrecondition, ProductNotSoldNowToken, &posifacev1.SaleServiceErr{
				Error: &posifacev1.SaleServiceErr_ProductNotSoldNow{ProductNotSoldNow: &posifacev1.ProductNotSoldNowErr{ProductId: med.ID, ProductName: med.Name}},
			})
		}

		// Resolve the selling unit (box/strip/tablet, …) — default base.
		unit, err := resolveSellUnit(tx, &med, req.Msg.ProductUnitId)
		if err != nil {
			return err
		}
		// Menu options + kitchen note (card R6): checked against the dish's
		// groups and frozen; the same dish with other picks is another line.
		picks, err := resolvePicks(ctx, tx, &med, req.Msg.OptionIds, req.Msg.OptionsChosen, req.Msg.Note)
		if err != nil {
			return err
		}
		// Saluran penjualan (card R9): an ojol order is priced for its channel.
		ch, err := common.SaleChannel(tx, sale)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}

		// Look up the existing line for this product + SAME unit + SAME picks.
		var existing model.SaleItem
		findErr := tx.Where("sale_id = ? AND product_id = ? AND product_unit_id = ? AND options_key = ?", sale.ID, med.ID, unit.ID, picks.key).
			First(&existing).Error
		if findErr != nil && !errors.Is(findErr, gorm.ErrRecordNotFound) {
			return connect.NewError(connect.CodeInternal, findErr)
		}
		newUnitQty := req.Msg.Qty
		if findErr == nil {
			newUnitQty = existing.Qty + req.Msg.Qty
		}
		newBaseQty := newUnitQty * int32(unit.Factor)

		if errors.Is(findErr, gorm.ErrRecordNotFound) {
			unitID := unit.ID
			item := model.SaleItem{
				SaleID:            sale.ID,
				ProductID:         med.ID,
				ProductUnitID:     &unitID,
				UnitName:          unit.Name,
				UnitFactor:        unit.Factor,
				Qty:               req.Msg.Qty,
				BaseQty:           req.Msg.Qty * int32(unit.Factor),
				UnitPriceSnapshot: unit.SellPrice,
				ListPriceSnapshot: unit.SellPrice,
				Note:              picks.note,
				OptionsKey:        picks.key,
				OptionsPrice:      picks.price,
			}
			if err := priceForChannel(tx, ch, &item, unit.SellPrice, picks.price); err != nil {
				return err
			}
			// Grosir: a qualifying wholesale tier replaces the unit price.
			if err := applyTierPrice(tx, &item); err != nil {
				return err
			}
			// Auto-apply the best qualifying product discount to the new line
			// (suppressed when a grosir tier applied).
			if err := recomputeLine(tx, &item); err != nil {
				return err
			}
			if err := tx.Create(&item).Error; err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
			if err := writePicks(tx, item.ID, picks); err != nil {
				return err
			}
		} else {
			existing.Qty = newUnitQty
			existing.BaseQty = newBaseQty
			existing.UnitName = unit.Name
			existing.UnitFactor = unit.Factor
			existing.UnitPriceSnapshot = unit.SellPrice
			existing.ListPriceSnapshot = unit.SellPrice
			existing.OptionsPrice = picks.price
			if err := priceForChannel(tx, ch, &existing, unit.SellPrice, picks.price); err != nil {
				return err
			}
			if err := writePicks(tx, existing.ID, picks); err != nil {
				return err
			}
			// Grosir: the merged qty may now cross a tier, so the WHOLE line
			// re-prices (6 + 6 = 12 buys all 12 at the tier price).
			if err := applyTierPrice(tx, &existing); err != nil {
				return err
			}
			// Re-resolve the line discount (auto product discount, or rescale a
			// manual one) off the new qty.
			if err := recomputeLine(tx, &existing); err != nil {
				return err
			}
			if err := tx.Save(&existing).Error; err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
		}

		if err := recomputeSaleTotals(tx, sale.ID); err != nil {
			return err
		}
		// Pharmacy gate: an Rx-required product needs a covering ACTIVE Rx.
		// No-op in retail mode (see assertRxCovers).
		return s.assertRxCovers(ctx, tx, sale, med.ID)
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}

	sale, err := s.loadFull(ctx, req.Msg.SaleId)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&posifacev1.AddItemResponse{Sale: saleToProto(sale)}), nil
}

// ProductNotSellableToken refuses adding an INGREDIENT (bahan baku) to a sale:
// it is stocked and bought, never sold (products.product_kind, 00075).
const ProductNotSellableToken = "sale.product_not_sellable"

// ProductSoldOutToken / ProductNotSoldNowToken refuse an item marked "Habis",
// or outside the days and hours it is sold (RecipeService.SetSoldOut /
// SetSellWindow, card R2).
const (
	ProductSoldOutToken    = "sale.product_sold_out"
	ProductNotSoldNowToken = "sale.product_not_sold_now"
)
