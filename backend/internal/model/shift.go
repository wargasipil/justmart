package model

import "time"

// CashDrawer is one till of a warehouse ("Laci 1", migration 00078). A PC
// remembers which drawer it is.
type CashDrawer struct {
	ID          string `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	WarehouseID string `gorm:"not null;type:uuid;column:warehouse_id"`
	Name        string `gorm:"not null"`
	Active      bool   `gorm:"not null;default:true"`
	CreatedAt   time.Time
	UpdatedAt   time.Time
}

func (CashDrawer) TableName() string { return "cash_drawers" }

// CashShift is one drawer's shift (Buka / Tutup kasir, card R4).
// ExpectedCash / CountedCash / Difference are frozen at close; CashCount is
// the per-denomination count as JSON.
type CashShift struct {
	ID           string     `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	WarehouseID  string     `gorm:"not null;type:uuid;column:warehouse_id"`
	DrawerID     string     `gorm:"not null;type:uuid;column:drawer_id"`
	Status       string     `gorm:"not null;default:'OPEN'"`
	OpenedBy     string     `gorm:"not null;type:uuid;column:opened_by"`
	OpenedAt     time.Time  `gorm:"not null;column:opened_at"`
	OpeningCash  int64      `gorm:"not null;default:0;column:opening_cash"`
	ClosedBy     *string    `gorm:"type:uuid;column:closed_by"`
	ClosedAt     *time.Time `gorm:"column:closed_at"`
	ExpectedCash int64      `gorm:"not null;default:0;column:expected_cash"`
	CountedCash  int64      `gorm:"not null;default:0;column:counted_cash"`
	Difference   int64      `gorm:"not null;default:0"`
	Coins        int64      `gorm:"not null;default:0"`
	CashCount    string     `gorm:"not null;default:'';column:cash_count"`
	CloseNote    string     `gorm:"not null;default:'';column:close_note"`
	CreatedAt    time.Time
}

func (CashShift) TableName() string { return "cash_shifts" }

// CashShiftMove is kas masuk / keluar during a shift (not a sale).
type CashShiftMove struct {
	ID        string `gorm:"primaryKey;type:uuid;default:gen_random_uuid()"`
	ShiftID   string `gorm:"not null;type:uuid;column:shift_id"`
	Direction string `gorm:"not null"` // IN | OUT
	Amount    int64  `gorm:"not null"`
	Note      string `gorm:"not null;default:''"`
	UserID    string `gorm:"not null;type:uuid;column:user_id"`
	CreatedAt time.Time
}

func (CashShiftMove) TableName() string { return "cash_shift_moves" }
