package sale

import (
	"context"
	"errors"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/history"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

func (s *SaleService) VoidSale(
	ctx context.Context,
	req *connect.Request[posifacev1.VoidSaleRequest],
) (*connect.Response[posifacev1.VoidSaleResponse], error) {
	if err := checkReason(req.Msg.Reason); err != nil {
		return nil, err
	}
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var sale model.Sale
		if err := common.RowLock(tx).
			Where("id = ?", req.Msg.SaleId).First(&sale).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return errSaleNotFound(req.Msg.SaleId)
			}
			return connect.NewError(connect.CodeInternal, err)
		}
		if sale.Status != saleStatusDraft {
			return errNotDraft(&sale)
		}
		// Bagi rata (card R7): money already taken for a part cannot vanish
		// with the bill.
		if sale.SplitParts > 0 {
			n, err := paidParts(tx, sale.ID)
			if err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
			if n > 0 {
				return errBillPartPaid(n, sale.SplitParts)
			}
		}
		// Dapur (card R8): cancelling an order the kitchen already had
		// cancels its dishes there (BATAL tickets, the void log).
		var items []model.SaleItem
		if err := tx.Where("sale_id = ? AND fired_qty > 0", sale.ID).Order("created_at, id").Find(&items).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		offs := make([]fired, 0, len(items))
		for _, it := range items {
			offs = append(offs, fired{item: it, qty: it.FiredQty})
		}
		if err := voidFired(tx, &sale, caller.UserID, req.Msg.Reason, offs, time.Now()); err != nil {
			return err
		}
		if err := tx.Model(&sale).Update("status", saleStatusVoided).Error; err != nil {
			return err
		}
		// Riwayat: "Draf dibatalkan" (card HS1).
		return recordSaleBy(tx, caller, sale.ID, history.SaleVoided, history.D{"reason": strings.TrimSpace(req.Msg.Reason)})
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	sale, err := s.loadFull(ctx, req.Msg.SaleId)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&posifacev1.VoidSaleResponse{Sale: saleToProto(sale)}), nil
}
