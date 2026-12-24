package table

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/history"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/sale"
)

// MergeTables joins two taken tables (Gabung meja): every dish of from's
// bills moves to into's first bill as it is (options, notes, what the
// kitchen already had), the guests add up, from's bills are dropped and from
// is free. A bill with a paid part is refused (sale.bill_part_paid).
func (s *TableService) MergeTables(
	ctx context.Context,
	req *connect.Request[posifacev1.MergeTablesRequest],
) (*connect.Response[posifacev1.MergeTablesResponse], error) {
	_, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	if req.Msg.FromTableId == req.Msg.IntoTableId {
		return nil, errSameTable(s.db.WithContext(ctx), wh, req.Msg.FromTableId)
	}
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		from, err := findTable(tx, wh, req.Msg.FromTableId)
		if err != nil {
			return err
		}
		into, err := findTable(tx, wh, req.Msg.IntoTableId)
		if err != nil {
			return err
		}
		src, err := openBills(tx, from.ID)
		if err != nil {
			return err
		}
		dst, err := openBills(tx, into.ID)
		if err != nil {
			return err
		}
		if len(src) == 0 {
			return errTableNotOpen(from)
		}
		if len(dst) == 0 {
			return errTableNotOpen(into)
		}
		ids := []string{dst[0].ID}
		var guests int32
		var sent bool
		for _, b := range src {
			ids = append(ids, b.ID)
			guests += b.GuestCount
			sent = sent || b.SentAt != nil
		}
		if err := refuseIfPartPaid(tx, ids...); err != nil {
			return err
		}
		target := dst[0]
		srcIDs := ids[1:]
		if err := tx.Model(&model.SaleItem{}).Where("sale_id IN ?", srcIDs).Update("sale_id", target.ID).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		up := map[string]any{"guest_count": target.GuestCount + guests}
		if sent && target.SentAt == nil {
			// Dishes the kitchen had arrive with the merged bill: it is an
			// open order now, as each source bill was.
			for _, b := range src {
				if b.SentAt != nil && (target.SentAt == nil || b.SentAt.Before(*target.SentAt)) {
					target.SentAt = b.SentAt
				}
			}
			up["sent_at"] = target.SentAt
		}
		if err := tx.Model(&model.Sale{}).Where("id = ?", target.ID).Updates(up).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if err := tx.Where("id IN ?", srcIDs).Delete(&model.Sale{}).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if err := history.Record(ctx, tx, history.DocSale, target.ID, history.SaleMerged, history.D{"bills": len(srcIDs)}); err != nil {
			return err
		}
		return sale.RecomputeTotals(tx, target.ID)
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	view, bills, err := s.tableAndBills(ctx, wh, req.Msg.IntoTableId)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&posifacev1.MergeTablesResponse{Table: view, Bills: bills}), nil
}
