package common

import (
	"context"
	"strconv"
	"strings"

	"gorm.io/gorm"
)

// Meja (card R7): the restaurant's tables and open bills.

const (
	// SettingKeyTableTooLong: after how many minutes an open table's card
	// turns amber ("Lebih 90 mnt"). Default DefaultTableTooLongMin.
	SettingKeyTableTooLong = "table_open_too_long_min"

	DefaultTableTooLongMin int32 = 90
	MinTableTooLongMin     int32 = 10
	MaxTableTooLongMin     int32 = 720

	// MaxSplitParts bounds Bagi rata (a bill paid in 2..20 equal parts).
	MaxSplitParts int32 = 20
	// MaxGuests bounds a table's covers.
	MaxGuests int32 = 200
)

// TableTooLongMin reads "Meja lama terbuka" (minutes); the default when unset
// or out of range.
func TableTooLongMin(ctx context.Context, db *gorm.DB) (int32, error) {
	v, err := getSetting(ctx, db, SettingKeyTableTooLong)
	if err != nil {
		return DefaultTableTooLongMin, err
	}
	n, perr := strconv.ParseInt(strings.TrimSpace(v), 10, 32)
	if perr != nil || int32(n) < MinTableTooLongMin || int32(n) > MaxTableTooLongMin {
		return DefaultTableTooLongMin, nil
	}
	return int32(n), nil
}

// SetTableTooLongMin stores "Meja lama terbuka" (the caller checks the range).
func SetTableTooLongMin(ctx context.Context, db *gorm.DB, minutes int32) error {
	return setSetting(ctx, db, SettingKeyTableTooLong, strconv.Itoa(int(minutes)))
}

// NextPartAmount is what the next part of a bill split in `parts` equal
// parts costs, when partsPaid parts paid `paid` of `total`: the rest shared
// evenly over the parts left, the odd rupiah on the earlier parts (so the
// first parts pay one rupiah more, never the last), the last part the exact
// rest. 0 when nothing is left.
func NextPartAmount(total, paid int64, parts, partsPaid int32) int64 {
	left := int64(parts - partsPaid)
	rest := total - paid
	if left <= 0 || rest <= 0 {
		return 0
	}
	if left == 1 {
		return rest
	}
	return (rest + left - 1) / left
}
