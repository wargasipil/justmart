package table

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// CreateTable adds a table to an area: a name unique in the outlet among
// live tables ("4", "T1", "Bar 2"; table.name_taken) and its seats (0..99).
func (s *TableService) CreateTable(
	ctx context.Context,
	req *connect.Request[posifacev1.CreateTableRequest],
) (*connect.Response[posifacev1.CreateTableResponse], error) {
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
	var t model.DiningTable
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if _, err := findArea(tx, wh, req.Msg.AreaId); err != nil {
			return err
		}
		taken, err := nameTaken(tx, &model.DiningTable{}, wh, name, "")
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if taken {
			return common.TokenError(connect.CodeAlreadyExists, "table.name_taken")
		}
		t = model.DiningTable{WarehouseID: wh, AreaID: req.Msg.AreaId, Name: name, Seats: req.Msg.Seats, Active: true}
		if err := tx.Create(&t).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		return nil
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&posifacev1.CreateTableResponse{Table: tableToProto(&t, nil, nil)}), nil
}
