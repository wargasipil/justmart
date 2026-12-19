package table

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// UpdateTable renames a table, changes its seats or moves it to another area
// of the outlet. A taken table keeps its bills through all of it.
func (s *TableService) UpdateTable(
	ctx context.Context,
	req *connect.Request[posifacev1.UpdateTableRequest],
) (*connect.Response[posifacev1.UpdateTableResponse], error) {
	_, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	name, err := cleanName(req.Msg.Name, maxTableName)
	if err != nil {
		return nil, err
	}
	if err := checkSeats(req.Msg.Seats); err != nil {
		return nil, err
	}
	var out *posifacev1.DiningTable
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		t, err := findTable(tx, wh, req.Msg.Id)
		if err != nil {
			return err
		}
		area := req.Msg.AreaId
		if area == "" {
			area = t.AreaID
		}
		if _, err := findArea(tx, wh, area); err != nil {
			return err
		}
		taken, err := nameTaken(tx, &model.DiningTable{}, wh, name, t.ID)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if taken {
			return common.TokenError(connect.CodeAlreadyExists, "table.name_taken")
		}
		t.Name, t.Seats, t.AreaID = name, req.Msg.Seats, area
		if err := tx.Model(t).Updates(map[string]any{"name": t.Name, "seats": t.Seats, "area_id": t.AreaID}).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		out, err = tableView(tx, t)
		return err
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&posifacev1.UpdateTableResponse{Table: out}), nil
}
