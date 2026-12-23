package common

import (
	"context"
	"strconv"
	"strings"
	"time"

	"gorm.io/gorm"
)

// SettingKeyEventsCaughtUpAt: unix seconds of the last boot that brought the event-fed tables (report tables,
// Keuangan) up to date with the operational tables (internal/catchup). Every boot of a build with the event bus
// writes it, so a row an operational table gained after it (and after the last event) was written by an older build.
const SettingKeyEventsCaughtUpAt = "events_caught_up_at"

// GetEventsCaughtUpAt reads SettingKeyEventsCaughtUpAt (zero = never written).
func GetEventsCaughtUpAt(ctx context.Context, db *gorm.DB) (time.Time, error) {
	v, err := getSetting(ctx, db, SettingKeyEventsCaughtUpAt)
	if err != nil || strings.TrimSpace(v) == "" {
		return time.Time{}, err
	}
	n, perr := strconv.ParseInt(strings.TrimSpace(v), 10, 64)
	if perr != nil || n <= 0 {
		return time.Time{}, nil
	}
	return time.Unix(n, 0), nil
}

// SetEventsCaughtUpAt writes SettingKeyEventsCaughtUpAt (pass the caller's transaction to commit it with the work).
func SetEventsCaughtUpAt(ctx context.Context, db *gorm.DB, t time.Time) error {
	return setSetting(ctx, db, SettingKeyEventsCaughtUpAt, strconv.FormatInt(t.Unix(), 10))
}
