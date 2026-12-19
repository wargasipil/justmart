package shift

import (
	"context"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// RecordCashMove records kas masuk / keluar on an open shift of the caller's
// warehouse ("Untuk" is required). Keuangan posts it on the warehouse's cash
// account (INCOME "Kas masuk laci" / EXPENSE "Kas keluar laci") from the
// shift_cash_moved event; no cash account set up = recorded on the shift
// only.
func (s *ShiftService) RecordCashMove(
	ctx context.Context,
	req *connect.Request[posifacev1.RecordCashMoveRequest],
) (*connect.Response[posifacev1.RecordCashMoveResponse], error) {
	caller, wh, err := s.callerWarehouse(ctx)
	if err != nil {
		return nil, err
	}
	var dir string
	switch req.Msg.Direction {
	case posifacev1.CashMoveDirection_CASH_MOVE_DIRECTION_IN:
		dir = directionIn
	case posifacev1.CashMoveDirection_CASH_MOVE_DIRECTION_OUT:
		dir = directionOut
	default:
		return nil, common.TokenError(connect.CodeInvalidArgument, "shift.direction_required")
	}
	if req.Msg.Amount <= 0 || req.Msg.Amount > maxCash {
		return nil, common.TokenError(connect.CodeInvalidArgument, "shift.amount_invalid")
	}
	note, err := cleanNote(req.Msg.Note)
	if err != nil {
		return nil, err
	}
	if note == "" {
		return nil, common.TokenError(connect.CodeInvalidArgument, "shift.note_required")
	}
	var out *posifacev1.Shift
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		sh, err := loadShift(tx, req.Msg.ShiftId, true)
		if err != nil {
			return err
		}
		if sh.WarehouseID != wh {
			return common.TokenError(connect.CodeNotFound, "shift.not_found")
		}
		if sh.Status != common.ShiftStatusOpen {
			return common.TokenError(connect.CodeFailedPrecondition, "shift.not_open")
		}
		now := time.Now()
		m := model.CashShiftMove{ShiftID: sh.ID, Direction: dir, Amount: req.Msg.Amount, Note: note, UserID: caller.UserID, CreatedAt: now}
		if err := tx.Create(&m).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		account, err := common.TakingsAccount(tx, sh.WarehouseID, common.PaymentCash)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if _, err := events.Enqueue(tx, events.TopicShiftCashMoved, events.ShiftCashMoved{
			MoveID: m.ID, ShiftID: sh.ID, WarehouseID: sh.WarehouseID, AccountID: account,
			Direction: dir, Amount: m.Amount, Note: note, ActorID: caller.UserID, OccurredAt: now.Unix(),
		}); err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		out, err = toProto(tx, sh, true)
		return err
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&posifacev1.RecordCashMoveResponse{Shift: out}), nil
}
