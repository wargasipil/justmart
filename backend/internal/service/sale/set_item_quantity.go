package sale

import (
	"context"
	"errors"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

func (s *SaleService) SetItemQuantity(
	ctx context.Context,
	req *connect.Request[posifacev1.SetItemQuantityRequest],
) (*connect.Response[posifacev1.SetItemQuantityResponse], error) {
	if req.Msg.Qty <= 0 {
		return nil, common.TokenError(connect.CodeInvalidArgument, "sale.qty_invalid")
	}
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		sale, err := s.draftForWrite(ctx, tx, req.Msg.SaleId)
		if err != nil {
			return err
		}
		var item model.SaleItem
		if err := tx.Where("id = ? AND sale_id = ?", req.Msg.ItemId, sale.ID).First(&item).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return connect.NewError(connect.CodeNotFound, errors.New("item not found"))
			}
			return connect.NewError(connect.CodeInternal, err)
		}
		factor := item.UnitFactor
		if factor < 1 {
			factor = 1
		}
		item.Qty = req.Msg.Qty
		item.BaseQty = req.Msg.Qty * int32(factor)
		// Grosir: re-resolve the wholesale tier off the new qty. This works from
		// the FROZEN list price rather than re-reading the catalog, so crossing a
		// threshold applies the tier and dropping back below it restores the
		// normal price (no ratchet), while a mid-cart catalog price edit still
		// doesn't disturb an open line.
		if err := applyTierPrice(tx, &item); err != nil {
			return err
		}
		// Re-resolve the line discount off the new qty (auto product discount, or
		// rescale a manual one — PERCENT/per-item track qty).
		if err := recomputeLine(tx, &item); err != nil {
			return err
		}
		if err := tx.Save(&item).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if err := recomputeSaleTotals(tx, sale.ID); err != nil {
			return err
		}
		// Pharmacy gate: re-check Rx coverage for the new quantity.
		return s.assertRxCovers(ctx, tx, sale, item.ProductID)
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	sale, err := s.loadFull(ctx, req.Msg.SaleId)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&posifacev1.SetItemQuantityResponse{Sale: saleToProto(sale)}), nil
}
