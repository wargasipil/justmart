package common

import (
	"context"
	"strconv"
	"time"

	"gorm.io/gorm"

	"github.com/justmart/backend/internal/model"
)

// Backup schedule + sign-out cut-off, stored in app_settings like every other
// owner setting. Absent keys mean the defaults San accepted: automatic backups
// ON, daily at 02:00 shop-local, kept 30 days.
const (
	SettingKeyBackupAutoEnabled = "backup_auto_enabled" // "1" | "0"
	SettingKeyBackupAutoTime    = "backup_auto_time"    // "HH:MM"
	SettingKeyBackupKeepDays    = "backup_keep_days"    // int days
	// SettingKeyAuthNotBefore: unix seconds; access tokens issued before it are
	// refused. Written after a restore so a restart keeps the sign-out.
	SettingKeyAuthNotBefore = "auth_not_before"

	DefaultBackupTime     = "02:00"
	DefaultBackupKeepDays = 30
	MaxBackupKeepDays     = 365
)

// BackupSchedule is the daily automatic backup setting.
type BackupSchedule struct {
	Enabled  bool
	Time     string // "HH:MM"
	KeepDays int32
}

// ParseBackupTime parses "HH:MM" (24h). ok=false on anything else.
func ParseBackupTime(s string) (hh, mm int, ok bool) {
	if len(s) != 5 || s[2] != ':' {
		return 0, 0, false
	}
	h, err1 := strconv.Atoi(s[:2])
	m, err2 := strconv.Atoi(s[3:])
	if err1 != nil || err2 != nil || h < 0 || h > 23 || m < 0 || m > 59 {
		return 0, 0, false
	}
	return h, m, true
}

// GetBackupSchedule reads the schedule, falling back to the defaults for any
// absent or unreadable value.
func GetBackupSchedule(ctx context.Context, db *gorm.DB) (BackupSchedule, error) {
	out := BackupSchedule{Enabled: true, Time: DefaultBackupTime, KeepDays: DefaultBackupKeepDays}
	// One Find (not three First): the scheduler reads this every tick, and
	// First logs "record not found" for every absent (= default) key.
	var rows []model.AppSetting
	if err := db.WithContext(ctx).Where("key IN ?", []string{
		SettingKeyBackupAutoEnabled, SettingKeyBackupAutoTime, SettingKeyBackupKeepDays,
	}).Find(&rows).Error; err != nil {
		return out, err
	}
	for _, r := range rows {
		switch r.Key {
		case SettingKeyBackupAutoEnabled:
			out.Enabled = r.Value != "0"
		case SettingKeyBackupAutoTime:
			if _, _, ok := ParseBackupTime(r.Value); ok {
				out.Time = r.Value
			}
		case SettingKeyBackupKeepDays:
			if n, perr := strconv.Atoi(r.Value); perr == nil && n >= 1 && n <= MaxBackupKeepDays {
				out.KeepDays = int32(n)
			}
		}
	}
	return out, nil
}

// SetBackupSchedule stores a validated schedule.
func SetBackupSchedule(ctx context.Context, db *gorm.DB, s BackupSchedule) error {
	on := "0"
	if s.Enabled {
		on = "1"
	}
	return db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := setSetting(ctx, tx, SettingKeyBackupAutoEnabled, on); err != nil {
			return err
		}
		if err := setSetting(ctx, tx, SettingKeyBackupAutoTime, s.Time); err != nil {
			return err
		}
		return setSetting(ctx, tx, SettingKeyBackupKeepDays, strconv.Itoa(int(s.KeepDays)))
	})
}

// GetAuthNotBefore returns the stored sign-everyone-out cut-off (zero = none).
func GetAuthNotBefore(ctx context.Context, db *gorm.DB) (time.Time, error) {
	v, err := getSetting(ctx, db, SettingKeyAuthNotBefore)
	if err != nil || v == "" {
		return time.Time{}, err
	}
	n, perr := strconv.ParseInt(v, 10, 64)
	if perr != nil || n <= 0 {
		return time.Time{}, nil
	}
	return time.Unix(n, 0), nil
}

// SetAuthNotBefore stores the cut-off.
func SetAuthNotBefore(ctx context.Context, db *gorm.DB, t time.Time) error {
	return setSetting(ctx, db, SettingKeyAuthNotBefore, strconv.FormatInt(t.Unix(), 10))
}
