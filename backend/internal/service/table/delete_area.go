package table

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// DeleteArea archives an empty area: its tables must be moved or deleted
// first (table.area_not_empty), so no table is ever orphaned.
func (s *TableService) DeleteArea(
	ctx context.Context,
	req *connect.Request[posifacev1.DeleteAreaRequest],
) (*connect.Response[posifacev1.DeleteAreaResponse], error) {
	_, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		a, err := findArea(tx, wh, req.Msg.Id)
		if err != nil {
			return err
		}
		var n int64
		if err := tx.Model(&model.DiningTable{}).Where("area_id = ? AND active = ?", a.ID, true).Count(&n).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if n > 0 {
			return tableErr(connect.CodeFailedPrecondition, "table.area_not_empty", &posifacev1.TableServiceErr{
				Error: &posifacev1.TableServiceErr_AreaNotEmpty{AreaNotEmpty: &posifacev1.AreaNotEmptyErr{AreaId: a.ID, AreaName: a.Name, TableCount: int32(n)}},
			})
		}
		return tx.Model(a).Update("active", false).Error
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&posifacev1.DeleteAreaResponse{}), nil
}
