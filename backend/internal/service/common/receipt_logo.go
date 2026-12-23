package common

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"

	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/printer"
)

// The shop's receipt logo (card CF1). The 1-bit renditions live in
// receipt_logos (one row per paper width, migration 00084); whether they
// print is the app_settings key below (absent = on, so a freshly uploaded
// logo prints).
const SettingKeyReceiptLogoEnabled = "receipt_logo_enabled"

// LogoPaperDots are the paper widths a logo is stored for, in dots.
var LogoPaperDots = []int{printer.Paper58Dots, printer.Paper80Dots}

// GetReceiptLogoEnabled reads "Cetak logo di struk"; true when never set.
func GetReceiptLogoEnabled(ctx context.Context, db *gorm.DB) (bool, error) {
	v, err := getSetting(ctx, db, SettingKeyReceiptLogoEnabled)
	if err != nil {
		return false, err
	}
	return v != "false", nil
}

// SetReceiptLogoEnabled stores "Cetak logo di struk".
func SetReceiptLogoEnabled(ctx context.Context, db *gorm.DB, on bool) error {
	v := "false"
	if on {
		v = "true"
	}
	return setSetting(ctx, db, SettingKeyReceiptLogoEnabled, v)
}

// LoadReceiptLogos returns the stored renditions keyed by paper dots (empty
// when the shop has no logo) and when they were stored.
func LoadReceiptLogos(ctx context.Context, db *gorm.DB) (map[int]printer.Bitmap, time.Time, error) {
	var rows []model.ReceiptLogo
	if err := db.WithContext(ctx).Order("paper_dots").Find(&rows).Error; err != nil {
		return nil, time.Time{}, err
	}
	out := make(map[int]printer.Bitmap, len(rows))
	var at time.Time
	for _, r := range rows {
		out[r.PaperDots] = printer.Bitmap{Width: r.Width, Height: r.Height, Bits: r.Bits}
		if r.UpdatedAt.After(at) {
			at = r.UpdatedAt
		}
	}
	return out, at, nil
}

// SaveReceiptLogos replaces the stored logo with the given renditions, in
// one transaction (never half a logo).
func SaveReceiptLogos(ctx context.Context, db *gorm.DB, logos map[int]printer.Bitmap) error {
	now := time.Now()
	return db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("1 = 1").Delete(&model.ReceiptLogo{}).Error; err != nil {
			return err
		}
		for _, dots := range LogoPaperDots {
			bm, ok := logos[dots]
			if !ok {
				return errors.New("receipt logo: missing a paper width")
			}
			row := model.ReceiptLogo{PaperDots: dots, Width: bm.Width, Height: bm.Height, Bits: bm.Bits, UpdatedAt: now}
			if err := tx.Create(&row).Error; err != nil {
				return err
			}
		}
		return nil
	})
}

// DeleteReceiptLogos removes the logo (both widths).
func DeleteReceiptLogos(ctx context.Context, db *gorm.DB) error {
	return db.WithContext(ctx).Where("1 = 1").Delete(&model.ReceiptLogo{}).Error
}

// ReceiptLogoFor is what a receipt prints for its paper width (chars per
// line): the stored rendition, or nil when the shop has none, it is switched
// off, or it cannot be read (a receipt never fails over its logo).
func ReceiptLogoFor(ctx context.Context, db *gorm.DB, widthChars int) *printer.Bitmap {
	on, err := GetReceiptLogoEnabled(ctx, db)
	if err != nil || !on {
		return nil
	}
	var rows []model.ReceiptLogo
	if err := db.WithContext(ctx).Where("paper_dots = ?", printer.PaperDotsForWidth(widthChars)).Limit(1).Find(&rows).Error; err != nil || len(rows) == 0 {
		return nil
	}
	row := rows[0]
	bm := printer.Bitmap{Width: row.Width, Height: row.Height, Bits: row.Bits}
	if !bm.Valid() {
		return nil
	}
	return &bm
}
