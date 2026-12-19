package table

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// UpdateArea renames an area and, when sort_order is given, moves it.
func (s *TableService) UpdateArea(
	ctx context.Context,
	req *connect.Request[posifacev1.UpdateAreaRequest],
) (*connect.Response[posifacev1.UpdateAreaResponse], error) {
	_, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	name, err := cleanName(req.Msg.Name, maxAreaName)
	if err != nil {
		return nil, err
	}
	var a *model.TableArea
	var count int64
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if a, err = findArea(tx, wh, req.Msg.Id); err != nil {
			return err
		}
		taken, err := nameTaken(tx, &model.TableArea{}, wh, name, a.ID)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if taken {
			return common.TokenError(connect.CodeAlreadyExists, "table.area_name_taken")
		}
		a.Name = name
		if req.Msg.SortOrder != nil {
			a.SortOrder = req.Msg.GetSortOrder()
		}
		if err := tx.Model(a).Updates(map[string]any{"name": a.Name, "sort_order": a.SortOrder}).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		return tx.Model(&model.DiningTable{}).Where("area_id = ? AND active = ?", a.ID, true).Count(&count).Error
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&posifacev1.UpdateAreaResponse{Area: &posifacev1.TableArea{Id: a.ID, Name: a.Name, SortOrder: a.SortOrder, TableCount: int32(count)}}), nil
}
