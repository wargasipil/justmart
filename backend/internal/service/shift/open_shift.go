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

// OpenShift opens a drawer of the caller's active warehouse with the cash in
// it (modal awal). One open shift per drawer (shift.drawer_busy); an
// inactive drawer cannot be opened (shift.drawer_inactive). Opening posts
// nothing to Keuangan: the float is money the cash account already holds.
func (s *ShiftService) OpenShift(
	ctx context.Context,
	req *connect.Request[posifacev1.OpenShiftRequest],
) (*connect.Response[posifacev1.OpenShiftResponse], error) {
	caller, wh, err := s.callerWarehouse(ctx)
	if err != nil {
		return nil, err
	}
	if req.Msg.OpeningCash < 0 || req.Msg.OpeningCash > maxCash {
		return nil, common.TokenError(connect.CodeInvalidArgument, "shift.amount_invalid")
	}
	var out *posifacev1.Shift
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		d, err := loadDrawer(tx, req.Msg.DrawerId, wh)
		if err != nil {
			return err
		}
		if !d.Active {
			return common.TokenError(connect.CodeFailedPrecondition, "shift.drawer_inactive")
		}
		busy, err := common.ExistsBy(tx, &model.CashShift{}, "drawer_id = ? AND status = ?", d.ID, common.ShiftStatusOpen)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if busy {
			return common.TokenError(connect.CodeAlreadyExists, "shift.drawer_busy")
		}
		now := time.Now()
		sh := model.CashShift{
			WarehouseID: wh, DrawerID: d.ID, Status: common.ShiftStatusOpen,
			OpenedBy: caller.UserID, OpenedAt: now, OpeningCash: req.Msg.OpeningCash, CreatedAt: now,
		}
		if err := tx.Create(&sh).Error; err != nil {
			// The partial unique index backstops a race with another till.
			return common.TokenError(connect.CodeAlreadyExists, "shift.drawer_busy")
		}
		out, err = toProto(tx, &sh, true)
		return err
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&posifacev1.OpenShiftResponse{Shift: out}), nil
}
