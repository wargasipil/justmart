package common

import (
	"context"
	"strconv"
	"strings"

	"gorm.io/gorm"
)

// Dapur (card R8): the kitchen settings (Pengaturan > Dapur & printer).

const (
	SettingKeyKitchenPrintOnSend = "kitchen_print_on_send"
	SettingKeyKitchenPrintVoid   = "kitchen_print_void"
	SettingKeyKitchenWarnMin     = "kitchen_warn_min"
	SettingKeyKitchenLateMin     = "kitchen_late_min"

	// The kitchen screen's card turns amber after DefaultKitchenWarnMin
	// minutes and red after DefaultKitchenLateMin (the mockup: 5 / 15).
	DefaultKitchenWarnMin int32 = 5
	DefaultKitchenLateMin int32 = 15
	MaxKitchenMinutes     int32 = 240

	// MaxVoidReasonLen bounds a BATAL ticket's reason (characters).
	MaxVoidReasonLen = 140
)

// KitchenSettings is what Pengaturan > Dapur & printer stores.
type KitchenSettings struct {
	PrintOnSend bool
	PrintVoid   bool
	WarnMin     int32
	LateMin     int32
}

// GetKitchenSettings reads the kitchen settings; the defaults (print both,
// 5 / 15 minutes) when unset or out of range.
func GetKitchenSettings(ctx context.Context, db *gorm.DB) (KitchenSettings, error) {
	out := KitchenSettings{PrintOnSend: true, PrintVoid: true, WarnMin: DefaultKitchenWarnMin, LateMin: DefaultKitchenLateMin}
	b := func(key string, def bool) (bool, error) {
		v, err := getSetting(ctx, db, key)
		if err != nil || strings.TrimSpace(v) == "" {
			return def, err
		}
		return v == "true", nil
	}
	n := func(key string, def int32) (int32, error) {
		v, err := getSetting(ctx, db, key)
		if err != nil {
			return def, err
		}
		x, perr := strconv.ParseInt(strings.TrimSpace(v), 10, 32)
		if perr != nil || x < 1 || int32(x) > MaxKitchenMinutes {
			return def, nil
		}
		return int32(x), nil
	}
	var err error
	if out.PrintOnSend, err = b(SettingKeyKitchenPrintOnSend, true); err != nil {
		return out, err
	}
	if out.PrintVoid, err = b(SettingKeyKitchenPrintVoid, true); err != nil {
		return out, err
	}
	if out.WarnMin, err = n(SettingKeyKitchenWarnMin, DefaultKitchenWarnMin); err != nil {
		return out, err
	}
	if out.LateMin, err = n(SettingKeyKitchenLateMin, DefaultKitchenLateMin); err != nil {
		return out, err
	}
	if out.LateMin <= out.WarnMin {
		out.WarnMin, out.LateMin = DefaultKitchenWarnMin, DefaultKitchenLateMin
	}
	return out, nil
}

// SetKitchenSettings stores the kitchen settings (the caller checks ranges).
func SetKitchenSettings(ctx context.Context, db *gorm.DB, s KitchenSettings) error {
	for k, v := range map[string]string{
		SettingKeyKitchenPrintOnSend: strconv.FormatBool(s.PrintOnSend),
		SettingKeyKitchenPrintVoid:   strconv.FormatBool(s.PrintVoid),
		SettingKeyKitchenWarnMin:     strconv.Itoa(int(s.WarnMin)),
		SettingKeyKitchenLateMin:     strconv.Itoa(int(s.LateMin)),
	} {
		if err := setSetting(ctx, db, k, v); err != nil {
			return err
		}
	}
	return nil
}
