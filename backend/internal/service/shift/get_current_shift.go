package shift

import (
	"context"
	"errors"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// GetCurrentShift is what a till asks when it opens: its drawer, the drawer's
// open shift (with the live expected cash) and its last closed shift ("Shift
// lalu ditutup dengan ..."), plus "Wajib buka kasir". drawer_id "" = the
// warehouse's first active drawer (its "Laci 1" is made when it has none), so
// a new PC needs no setup; the till remembers the drawer it was given.
func (s *ShiftService) GetCurrentShift(
	ctx context.Context,
	req *connect.Request[posifacev1.GetCurrentShiftRequest],
) (*connect.Response[posifacev1.GetCurrentShiftResponse], error) {
	_, wh, err := s.callerWarehouse(ctx)
	if err != nil {
		return nil, err
	}
	out := &posifacev1.GetCurrentShiftResponse{}
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var d *model.CashDrawer
		if req.Msg.DrawerId != "" {
			if d, err = loadDrawer(tx, req.Msg.DrawerId, wh); err != nil {
				return err
			}
		} else {
			if err := ensureDefaultDrawer(tx, wh); err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
			var first model.CashDrawer
			err := tx.Where("warehouse_id = ? AND active", wh).Order("lower(name), id").First(&first).Error
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return errs.New(connect.CodeFailedPrecondition, "shift.no_drawer", &posifacev1.ShiftServiceErr{
					Error: &posifacev1.ShiftServiceErr_NoDrawer{NoDrawer: &posifacev1.NoDrawerErr{}},
				})
			}
			if err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
			d = &first
		}
		ds, err := drawersToProto(tx, []model.CashDrawer{*d})
		if err != nil {
			return err
		}
		out.Drawer = ds[0]
		var open model.CashShift
		if err := tx.Where("drawer_id = ? AND status = ?", d.ID, common.ShiftStatusOpen).Limit(1).Find(&open).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if open.ID != "" {
			if out.Shift, err = toProto(tx, &open, true); err != nil {
				return err
			}
		}
		var last model.CashShift
		if err := tx.Where("drawer_id = ? AND status = ?", d.ID, common.ShiftStatusClosed).
			Order("closed_at DESC, id DESC").Limit(1).Find(&last).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if last.ID != "" {
			if out.LastClosed, err = toProto(tx, &last, false); err != nil {
				return err
			}
		}
		out.RequireShift, err = common.GetRequireShift(ctx, tx)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		return nil
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(out), nil
}
