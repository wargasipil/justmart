package common

import (
	"context"
	"errors"
	"strings"

	"connectrpc.com/connect"
	"gorm.io/gorm"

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
			return nil, TokenError(connect.CodeFailedPrecondition, "shift.required")
		}
		return nil, nil
	}
	var sh model.CashShift
	err := RowLock(tx).Where("id = ?", shiftID).First(&sh).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, TokenError(connect.CodeNotFound, "shift.not_found")
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if sh.Status != ShiftStatusOpen {
		return nil, TokenError(connect.CodeFailedPrecondition, "shift.not_open")
	}
	if warehouseID != "" && sh.WarehouseID != warehouseID {
		return nil, TokenError(connect.CodeFailedPrecondition, "shift.wrong_warehouse")
	}
	return &sh.ID, nil
}
