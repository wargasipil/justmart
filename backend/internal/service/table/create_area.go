package table

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// CreateArea adds an area to the outlet (Pengaturan > Meja & area), last in
// the order. Names are unique per outlet among live areas, any case.
func (s *TableService) CreateArea(
	ctx context.Context,
	req *connect.Request[posifacev1.CreateAreaRequest],
) (*connect.Response[posifacev1.CreateAreaResponse], error) {
	_, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	name, err := cleanName(req.Msg.Name, maxAreaName)
	if err != nil {
		return nil, err
	}
	var a model.TableArea
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		taken, err := nameTaken(tx, &model.TableArea{}, wh, name, "")
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if taken {
			return common.TokenError(connect.CodeAlreadyExists, "table.area_name_taken")
		}
		var last int32
		if err := tx.Model(&model.TableArea{}).Where("warehouse_id = ? AND active = ?", wh, true).
			Select("COALESCE(MAX(sort_order), 0)").Scan(&last).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		a = model.TableArea{WarehouseID: wh, Name: name, SortOrder: last + 1, Active: true}
		if err := tx.Create(&a).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		return nil
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&posifacev1.CreateAreaResponse{Area: &posifacev1.TableArea{Id: a.ID, Name: a.Name, SortOrder: a.SortOrder}}), nil
}
