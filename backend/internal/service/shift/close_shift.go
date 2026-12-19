package shift

import (
	"context"
	"fmt"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// CloseShift closes an open shift of the caller's warehouse with the count
// (notes per denomination + the coins as one amount). The expected cash is
// computed and frozen with the count and the difference; Keuangan books the
// difference as Selisih kas (an ADJUSTMENT on the warehouse's cash account)
// from the shift_closed event. Any till role of the warehouse may close it
// (the next cashier often counts).
func (s *ShiftService) CloseShift(
	ctx context.Context,
	req *connect.Request[posifacev1.CloseShiftRequest],
) (*connect.Response[posifacev1.CloseShiftResponse], error) {
	caller, wh, err := s.callerWarehouse(ctx)
	if err != nil {
		return nil, err
	}
	counted, countJSON, err := countLines(req.Msg.Count, req.Msg.Coins)
	if err != nil {
		return nil, err
	}
	note, err := cleanNote(req.Msg.Note)
	if err != nil {
		return nil, err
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
		sm, err := shiftSums(tx, sh.ID)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		expected := sm.expected(sh.OpeningCash)
		now := time.Now()
		closer := caller.UserID
		sh.Status, sh.ClosedBy, sh.ClosedAt = common.ShiftStatusClosed, &closer, &now
		sh.ExpectedCash, sh.CountedCash, sh.Difference = expected, counted, counted-expected
		sh.Coins, sh.CashCount, sh.CloseNote = req.Msg.Coins, countJSON, note
		if err := tx.Model(&model.CashShift{}).Where("id = ?", sh.ID).Updates(map[string]any{
			"status": sh.Status, "closed_by": closer, "closed_at": now,
			"expected_cash": expected, "counted_cash": counted, "difference": sh.Difference,
			"coins": sh.Coins, "cash_count": countJSON, "close_note": note,
		}).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if sh.Difference != 0 {
			account, err := common.TakingsAccount(tx, sh.WarehouseID, common.PaymentCash)
			if err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
			var d model.CashDrawer
			if err := tx.Select("name").Where("id = ?", sh.DrawerID).First(&d).Error; err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
			entryNote := fmt.Sprintf("Selisih kas %s", d.Name)
			if note != "" {
				entryNote += ": " + note
			}
			if _, err := events.Enqueue(tx, events.TopicShiftClosed, events.ShiftClosed{
				ShiftID: sh.ID, WarehouseID: sh.WarehouseID, AccountID: account,
				Difference: sh.Difference, Note: entryNote, ActorID: closer, OccurredAt: now.Unix(),
			}); err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
		}
		out, err = toProto(tx, sh, true)
		return err
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&posifacev1.CloseShiftResponse{Shift: out}), nil
}
