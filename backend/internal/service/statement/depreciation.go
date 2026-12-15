package statement

import (
	"time"

	"github.com/justmart/backend/internal/model"
)

// DateLayout is the format of the register's dates (shop-local).
const DateLayout = "2006-01-02"

// LocalDate parses a "YYYY-MM-DD" shop-local date to its midnight.
func LocalDate(s string) (time.Time, error) {
	return time.ParseInLocation(DateLayout, s, time.Local)
}

// Depreciation is the straight-line schedule of one fixed asset: the
// depreciable amount (cost - residual) spread over UsefulLifeMonths equal
// monthly charges, the last one taking the rounding so the charges add up
// exactly. The month of purchase is month 0, and each month's charge falls
// on the last second of that month, so a monthly statement carries its own
// month's charge and a daily one carries it on the month's last day.
// Depreciation stops when the asset is disposed of: only charges falling
// before the disposal instant count.
type Depreciation struct {
	Cost     int64
	Residual int64
	Life     int32
	Purchase time.Time // local midnight of the purchase date
	Disposed time.Time // local midnight of the disposal date; zero = in use
}

// ScheduleOf builds the schedule of a register row (dates already checked
// when the row was written; a bad date yields a zero Purchase, which never
// depreciates).
func ScheduleOf(a *model.FixedAsset) Depreciation {
	p, _ := LocalDate(a.PurchaseDate)
	d := Depreciation{Cost: a.Cost, Residual: a.ResidualValue, Life: a.UsefulLifeMonths, Purchase: p}
	if a.DisposedDate != "" {
		d.Disposed, _ = LocalDate(a.DisposedDate)
	}
	return d
}

// Monthly is the regular monthly charge (floor).
func (d Depreciation) Monthly() int64 {
	if d.Life <= 0 || d.Cost <= d.Residual {
		return 0
	}
	return (d.Cost - d.Residual) / int64(d.Life)
}

// Charge is month k's charge (0-based); the last month takes the remainder.
func (d Depreciation) Charge(k int) int64 {
	if k < 0 || k >= int(d.Life) {
		return 0
	}
	m := d.Monthly()
	if k == int(d.Life)-1 {
		return (d.Cost - d.Residual) - m*int64(d.Life-1)
	}
	return m
}

// ChargeAt is the instant month k's charge falls: the last second of the k-th
// month counting the purchase month as 0.
func (d Depreciation) ChargeAt(k int) time.Time {
	first := time.Date(d.Purchase.Year(), d.Purchase.Month(), 1, 0, 0, 0, 0, time.Local)
	return first.AddDate(0, k+1, 0).Add(-time.Second)
}

// InUseAt reports whether the asset is on the books as of t (exclusive): bought
// before t and not yet disposed of before t.
func (d Depreciation) InUseAt(t time.Time) bool {
	if d.Purchase.IsZero() || !d.Purchase.Before(t) {
		return false
	}
	return d.Disposed.IsZero() || !d.Disposed.Before(t)
}

// AccumulatedAt is the depreciation charged before t, ignoring disposal's
// removal (the book value at the disposal instant uses it): every month whose
// charge falls before t and, when disposed of, before the disposal instant.
func (d Depreciation) AccumulatedAt(t time.Time) int64 {
	if d.Purchase.IsZero() || !d.Purchase.Before(t) {
		return 0
	}
	limit := t
	if !d.Disposed.IsZero() && d.Disposed.Before(limit) {
		limit = d.Disposed
	}
	var sum int64
	for k := 0; k < int(d.Life); k++ {
		if !d.ChargeAt(k).Before(limit) {
			break
		}
		sum += d.Charge(k)
	}
	return sum
}

// ExpenseIn is the depreciation charged in [a, b).
func (d Depreciation) ExpenseIn(a, b time.Time) int64 {
	if a.IsZero() {
		return d.AccumulatedAt(b)
	}
	return d.AccumulatedAt(b) - d.AccumulatedAt(a)
}

// BookValueAt is cost - accumulated while in use at t, 0 otherwise.
func (d Depreciation) BookValueAt(t time.Time) int64 {
	if !d.InUseAt(t) {
		return 0
	}
	return d.Cost - d.AccumulatedAt(t)
}
