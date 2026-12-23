package shift

import (
	"connectrpc.com/connect"
	"gorm.io/gorm"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// The shift service's typed errors (docs/errors.md, card E2): the token
// stays the Connect message, the detail is a ShiftServiceErr case or a
// CommonErr.

func errShiftNotFound(id string) *connect.Error {
	return errs.NotFound("shift.not_found", "shift", id, "")
}

func errDrawerNotFound(id string) *connect.Error {
	return errs.NotFound("shift.drawer_not_found", "drawer", id, "")
}

func errDrawerNameTaken(name string) *connect.Error {
	return errs.Taken("shift.drawer_name_taken", "drawer", "name", name, "", name)
}

func errNoteTooLong() *connect.Error {
	return errs.Invalid("shift.note_too_long", &errorifacev1.InvalidFieldErr{Field: "note", Rule: "max_len", Max: maxNote})
}

// errShiftNotOpen names the drawer and when the shift was closed.
func errShiftNotOpen(tx *gorm.DB, sh *model.CashShift) *connect.Error {
	return common.ShiftNotOpenErr(tx, sh)
}

// errDrawerBusy names who has the drawer open, and since when.
func errDrawerBusy(tx *gorm.DB, code connect.Code, d *model.CashDrawer) *connect.Error {
	e := &posifacev1.DrawerBusyErr{DrawerId: d.ID, DrawerName: d.Name}
	var sh model.CashShift
	if tx.Where("drawer_id = ? AND status = ?", d.ID, common.ShiftStatusOpen).Limit(1).Find(&sh).Error == nil && sh.ID != "" {
		e.OpenedUnix = sh.OpenedAt.Unix()
		var u model.User
		if tx.Select("id", "name").Where("id = ?", sh.OpenedBy).Limit(1).Find(&u).Error == nil {
			e.CashierName = u.Name
		}
	}
	return errs.New(code, "shift.drawer_busy", &posifacev1.ShiftServiceErr{
		Error: &posifacev1.ShiftServiceErr_DrawerBusy{DrawerBusy: e},
	})
}

func errAmountInvalid(field string, min int64) *connect.Error {
	return errs.New(connect.CodeInvalidArgument, "shift.amount_invalid", &posifacev1.ShiftServiceErr{
		Error: &posifacev1.ShiftServiceErr_AmountInvalid{AmountInvalid: &posifacev1.CashAmountInvalidErr{
			Field: field, MinAmount: min, MaxAmount: maxCash,
		}},
	})
}

func errCountInvalid(denomination int64) *connect.Error {
	return errs.New(connect.CodeInvalidArgument, "shift.count_invalid", &posifacev1.ShiftServiceErr{
		Error: &posifacev1.ShiftServiceErr_CountInvalid{CountInvalid: &posifacev1.CashCountInvalidErr{
			DenominationAmount: denomination, MaxAmount: maxCash,
		}},
	})
}
