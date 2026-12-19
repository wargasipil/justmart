// Package shift implements pos_iface.v1.ShiftService: Buka / Tutup kasir
// (card R4, core for every business type, decision 8). Drawers (tills) per
// warehouse, one open shift per drawer, kas masuk / keluar, the close with a
// count, and the shift report. Money reaches Keuangan through events
// (shift_cash_moved / shift_closed), like a sale's takings.
//
// One RPC per file; helpers.go holds loading and the shift's sums.
package shift

import "gorm.io/gorm"

type ShiftService struct {
	db *gorm.DB
}

func NewShiftService(db *gorm.DB) *ShiftService {
	return &ShiftService{db: db}
}

// Limits on what a user types.
const (
	maxDrawerName = 40
	maxNote       = 200
	// maxCash caps a typed amount (Rp 10 miliar), well beyond any drawer.
	maxCash int64 = 10_000_000_000
)
