package events

// Buka / Tutup kasir (card R4). Both carry the warehouse's CASH takings
// account resolved when the shift acted ("" = none set up: nothing posts).

// Cash move directions (ShiftCashMoved.Direction).
const (
	CashMoveIn  = "IN"
	CashMoveOut = "OUT"
)

// ShiftCashMoved is published by RecordCashMove: kas masuk / keluar during a
// shift. Keuangan posts INCOME (in) / EXPENSE (out).
type ShiftCashMoved struct {
	MoveID      string `json:"move_id"`
	ShiftID     string `json:"shift_id"`
	WarehouseID string `json:"warehouse_id"`
	AccountID   string `json:"account_id"`
	Direction   string `json:"direction"` // IN | OUT
	Amount      int64  `json:"amount"`    // positive
	Note        string `json:"note"`
	ActorID     string `json:"actor_id"`
	OccurredAt  int64  `json:"occurred_at"`
}

// ShiftClosed is published by CloseShift. Difference = counted - expected
// (negative = short); Keuangan posts it as an ADJUSTMENT (Selisih kas), and
// nothing when it is 0.
type ShiftClosed struct {
	ShiftID     string `json:"shift_id"`
	WarehouseID string `json:"warehouse_id"`
	AccountID   string `json:"account_id"`
	Difference  int64  `json:"difference"`
	Note        string `json:"note"`
	ActorID     string `json:"actor_id"`
	OccurredAt  int64  `json:"occurred_at"`
}
