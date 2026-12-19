package shift

import (
	"context"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// CreateDrawer adds a drawer (till) to the caller's active warehouse. Names
// are unique per warehouse, case-insensitively (shift.drawer_name_taken).
func (s *ShiftService) CreateDrawer(
	ctx context.Context,
	req *connect.Request[posifacev1.CreateDrawerRequest],
) (*connect.Response[posifacev1.CreateDrawerResponse], error) {
	_, wh, err := s.callerWarehouse(ctx)
	if err != nil {
		return nil, err
	}
	name, err := cleanName(req.Msg.Name)
	if err != nil {
		return nil, err
	}
	var out *posifacev1.CashDrawer
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		taken, err := common.ExistsBy(tx, &model.CashDrawer{}, "warehouse_id = ? AND lower(name) = lower(?)", wh, name)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if taken {
			return common.TokenError(connect.CodeAlreadyExists, "shift.drawer_name_taken")
		}
		now := time.Now()
		d := model.CashDrawer{WarehouseID: wh, Name: name, Active: true, CreatedAt: now, UpdatedAt: now}
		if err := tx.Create(&d).Error; err != nil {
			return common.TokenError(connect.CodeAlreadyExists, "shift.drawer_name_taken")
		}
		ps, err := drawersToProto(tx, []model.CashDrawer{d})
		if err != nil {
			return err
		}
		out = ps[0]
		return nil
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&posifacev1.CreateDrawerResponse{Drawer: out}), nil
}
