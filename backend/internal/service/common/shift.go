package common

import (
	"context"
	"errors"
	"strings"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
)

// Buka / Tutup kasir (card R4, core for every business type).
const (
	// SettingKeyRequireShift = "Wajib buka kasir": "true" = a sale needs an
	// open shift (the Kasir is blocked until a drawer is open).
	SettingKeyRequireShift = "require_shift"

	ShiftStatusOpen   = "OPEN"
	ShiftStatusClosed = "CLOSED"
)

// GetRequireShift reads "Wajib buka kasir" (off when unset).
func GetRequireShift(ctx context.Context, db *gorm.DB) (bool, error) {
	v, err := getSetting(ctx, db, SettingKeyRequireShift)
	return strings.TrimSpace(v) == "true", err
}

// SetRequireShift stores "Wajib buka kasir".
func SetRequireShift(ctx context.Context, db *gorm.DB, on bool) error {
	v := "false"
	if on {
		v = "true"
	}
	return setSetting(ctx, db, SettingKeyRequireShift, v)
}

// TillShift checks the shift a sale / refund / payment names, inside the
// caller's transaction: it must exist, be OPEN and belong to warehouseID.
// shiftID "" returns nil (no shift) unless required, then shift.required.
// The shift row is read FOR UPDATE (Postgres) so a concurrent CloseShift
// waits for the sale, and the sale lands inside the shift it closes.
func TillShift(tx *gorm.DB, shiftID, warehouseID string, required bool) (*string, error) {
	if shiftID == "" {
		if required {
			return nil, errs.New(connect.CodeFailedPrecondition, "shift.required", &posifacev1.ShiftServiceErr{
				Error: &posifacev1.ShiftServiceErr_ShiftRequired{ShiftRequired: &posifacev1.ShiftRequiredErr{}},
			})
		}
		return nil, nil
	}
	var sh model.CashShift
	err := RowLock(tx).Where("id = ?", shiftID).First(&sh).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, errs.NotFound("shift.not_found", "shift", shiftID, "")
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if sh.Status != ShiftStatusOpen {
		return nil, ShiftNotOpenErr(tx, &sh)
	}
	if warehouseID != "" && sh.WarehouseID != warehouseID {
		var wh model.Warehouse
		_ = tx.Select("id", "name").Where("id = ?", sh.WarehouseID).Limit(1).Find(&wh).Error
		return nil, errs.New(connect.CodeFailedPrecondition, "shift.wrong_warehouse", &posifacev1.ShiftServiceErr{
			Error: &posifacev1.ShiftServiceErr_WrongWarehouse{WrongWarehouse: &posifacev1.ShiftWrongWarehouseErr{
				ShiftId: sh.ID, WarehouseName: wh.Name,
			}},
		})
	}
	return &sh.ID, nil
}

// ShiftNotOpenErr: the shift a request names is closed (shift.not_open),
// naming its drawer and when it was closed (typed error, docs/errors.md).
func ShiftNotOpenErr(tx *gorm.DB, sh *model.CashShift) *connect.Error {
	e := &posifacev1.ShiftNotOpenErr{ShiftId: sh.ID}
	var d model.CashDrawer
	if tx.Select("id", "name").Where("id = ?", sh.DrawerID).Limit(1).Find(&d).Error == nil {
		e.DrawerName = d.Name
	}
	if sh.ClosedAt != nil {
		e.ClosedUnix = sh.ClosedAt.Unix()
	}
	return errs.New(connect.CodeFailedPrecondition, "shift.not_open", &posifacev1.ShiftServiceErr{
		Error: &posifacev1.ShiftServiceErr_ShiftNotOpen{ShiftNotOpen: e},
	})
}
