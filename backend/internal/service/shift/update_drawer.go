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

// UpdateDrawer renames a drawer of the caller's active warehouse and turns it
// on or off. A drawer with an open shift cannot be turned off
// (shift.drawer_busy): close the shift first.
func (s *ShiftService) UpdateDrawer(
	ctx context.Context,
	req *connect.Request[posifacev1.UpdateDrawerRequest],
) (*connect.Response[posifacev1.UpdateDrawerResponse], error) {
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
		d, err := loadDrawer(tx, req.Msg.Id, wh)
		if err != nil {
			return err
		}
		taken, err := common.ExistsBy(tx, &model.CashDrawer{}, "warehouse_id = ? AND lower(name) = lower(?) AND id <> ?", wh, name, d.ID)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if taken {
			return common.TokenError(connect.CodeAlreadyExists, "shift.drawer_name_taken")
		}
		if !req.Msg.Active {
			busy, err := common.ExistsBy(tx, &model.CashShift{}, "drawer_id = ? AND status = ?", d.ID, common.ShiftStatusOpen)
			if err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
			if busy {
				return common.TokenError(connect.CodeFailedPrecondition, "shift.drawer_busy")
			}
		}
		if err := tx.Model(d).Updates(map[string]any{"name": name, "active": req.Msg.Active, "updated_at": time.Now()}).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		d.Name, d.Active = name, req.Msg.Active
		ps, err := drawersToProto(tx, []model.CashDrawer{*d})
		if err != nil {
			return err
		}
		out = ps[0]
		return nil
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&posifacev1.UpdateDrawerResponse{Drawer: out}), nil
}
