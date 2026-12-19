package table

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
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
		return nil, common.TokenError(connect.CodeInvalidArgument, "table.same_table")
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
			return common.TokenError(connect.CodeFailedPrecondition, "table.not_open")
		}
		taken, err := openBills(tx, to.ID)
		if err != nil {
			return err
		}
		if len(taken) > 0 {
			return common.TokenError(connect.CodeFailedPrecondition, "table.not_free")
		}
		if err := tx.Model(&model.Sale{}).Where("table_id = ? AND status = ?", from.ID, common.SaleStatusDraft).
			Update("table_id", to.ID).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		out, err = tableView(tx, to)
		return err
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&posifacev1.MoveTableResponse{Table: out}), nil
}
