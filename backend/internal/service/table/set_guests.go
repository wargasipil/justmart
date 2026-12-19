package table

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// SetGuests changes how many guests sit at a taken table (kept on its first
// bill; the other bills carry 0).
func (s *TableService) SetGuests(
	ctx context.Context,
	req *connect.Request[posifacev1.SetGuestsRequest],
) (*connect.Response[posifacev1.SetGuestsResponse], error) {
	_, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	if err := checkGuests(req.Msg.GuestCount); err != nil {
		return nil, err
	}
	var out *posifacev1.DiningTable
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		t, err := findTable(tx, wh, req.Msg.TableId)
		if err != nil {
			return err
		}
		bills, err := openBills(tx, t.ID)
		if err != nil {
			return err
		}
		if len(bills) == 0 {
			return common.TokenError(connect.CodeFailedPrecondition, "table.not_open")
		}
		ids := make([]string, 0, len(bills))
		for _, b := range bills[1:] {
			ids = append(ids, b.ID)
		}
		if err := tx.Model(&model.Sale{}).Where("id = ?", bills[0].ID).Update("guest_count", req.Msg.GuestCount).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if len(ids) > 0 {
			if err := tx.Model(&model.Sale{}).Where("id IN ?", ids).Update("guest_count", 0).Error; err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
		}
		out, err = tableView(tx, t)
		return err
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&posifacev1.SetGuestsResponse{Table: out}), nil
}
