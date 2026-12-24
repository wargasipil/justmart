package table

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/history"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// MoveTable moves every open bill of a table to a free table of the outlet
// (Pindah meja): the guests change tables, their bills (lines, what the
// kitchen had, paid parts) go with them. A taken target is refused
// (table.not_free); so is a table with no bill (table.not_open).
func (s *TableService) MoveTable(
	ctx context.Context,
	req *connect.Request[posifacev1.MoveTableRequest],
) (*connect.Response[posifacev1.MoveTableResponse], error) {
	_, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	if req.Msg.FromTableId == req.Msg.ToTableId {
		return nil, errSameTable(s.db.WithContext(ctx), wh, req.Msg.FromTableId)
	}
	var out *posifacev1.DiningTable
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		from, err := findTable(tx, wh, req.Msg.FromTableId)
		if err != nil {
			return err
		}
		to, err := findTable(tx, wh, req.Msg.ToTableId)
		if err != nil {
			return err
		}
		bills, err := openBills(tx, from.ID)
		if err != nil {
			return err
		}
		if len(bills) == 0 {
			return errTableNotOpen(from)
		}
		taken, err := openBills(tx, to.ID)
		if err != nil {
			return err
		}
		if len(taken) > 0 {
			return tableErr(connect.CodeFailedPrecondition, "table.not_free", &posifacev1.TableServiceErr{
				Error: &posifacev1.TableServiceErr_NotFree{NotFree: &posifacev1.TableNotFreeErr{TableId: to.ID, TableName: to.Name}},
			})
		}
		if err := tx.Model(&model.Sale{}).Where("table_id = ? AND status = ?", from.ID, common.SaleStatusDraft).
			Update("table_id", to.ID).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		// Riwayat on each bill that moved (card HS1).
		var moved []string
		if err := tx.Model(&model.Sale{}).Where("table_id = ? AND status = ?", to.ID, common.SaleStatusDraft).Pluck("id", &moved).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		for _, id := range moved {
			if err := history.Record(ctx, tx, history.DocSale, id, history.SaleTableMoved, history.D{"from": from.Name, "to": to.Name}); err != nil {
				return err
			}
		}
		out, err = tableView(tx, to)
		return err
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&posifacev1.MoveTableResponse{Table: out}), nil
}
