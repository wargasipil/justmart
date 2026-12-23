package sale

import (
	"context"
	"errors"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// SetItemOptions replaces a DRAFT line's options and kitchen note (card R6:
// the options dialog's "Ubah"). The picks are checked as AddItem checks them
// (always as chosen: no defaults are filled in), the line keeps its qty and
// its id, and its price follows the new options. Restaurant only (the gate).
func (s *SaleService) SetItemOptions(
	ctx context.Context,
	req *connect.Request[posifacev1.SetItemOptionsRequest],
) (*connect.Response[posifacev1.SetItemOptionsResponse], error) {
	if err := checkReason(req.Msg.Reason); err != nil {
		return nil, err
	}
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		sale, err := s.draftForWrite(ctx, tx, req.Msg.SaleId)
		if err != nil {
			return err
		}
		var item model.SaleItem
		if err := tx.Where("id = ? AND sale_id = ?", req.Msg.ItemId, sale.ID).First(&item).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return errItemNotFound(req.Msg.ItemId)
			}
			return connect.NewError(connect.CodeInternal, err)
		}
		picks, err := resolvePicks(ctx, tx, &model.Product{ID: item.ProductID, Name: productName(tx, item.ProductID)}, req.Msg.OptionIds, true, req.Msg.Note)
		if err != nil {
			return err
		}
		// Dapur (card R8): a dish the kitchen already had, changed = it is
		// cancelled there (BATAL, with its old options) and goes out again,
		// changed, with the next send.
		if item.FiredQty > 0 && (picks.key != item.OptionsKey || picks.note != item.Note) {
			if err := voidFired(tx, sale, caller.UserID, req.Msg.Reason, []fired{{item: item, qty: item.FiredQty}}, time.Now()); err != nil {
				return err
			}
			item.FiredQty = 0
		}
		item.Note = picks.note
		item.OptionsKey = picks.key
		// Saluran penjualan (card R9): the options take the channel's markup.
		ch, err := common.SaleChannel(tx, sale)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		item.OptionsPrice = channelOptions(ch, picks.price)
		if err := writePicks(tx, item.ID, picks); err != nil {
			return err
		}
		if err := applyTierPrice(tx, &item); err != nil {
			return err
		}
		if err := recomputeLine(tx, &item); err != nil {
			return err
		}
		if err := tx.Save(&item).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		return recomputeSaleTotals(tx, sale.ID)
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	sale, err := s.loadFull(ctx, req.Msg.SaleId)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&posifacev1.SetItemOptionsResponse{Sale: saleToProto(sale)}), nil
}

// ItemNotFoundToken: the line is not on this sale.
const ItemNotFoundToken = "sale.item_not_found"
