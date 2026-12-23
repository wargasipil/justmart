package common

import (
	"errors"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
)

// Tutup buku (Keuangan). finance_books holds one row: closed_through, a
// shop-local "YYYY-MM-DD" ("" = nothing closed). Money dated on or before that
// day can no longer be posted by hand; event-fed postings dated there book on
// the first open day instead (finance/events.go).

// ClosedThroughLayout is the date format of closed_through.
const ClosedThroughLayout = "2006-01-02"

// BooksClosedThrough reads closed_through ("" = nothing closed). A database
// without the row (it is seeded by migration 00071) counts as open.
func BooksClosedThrough(tx *gorm.DB) (string, error) {
	var b model.FinanceBooks
	if err := tx.Where("id = 1").First(&b).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return "", nil
		}
		return "", err
	}
	return b.ClosedThrough, nil
}

// BooksOpenFrom is the first instant of the first open day: local midnight
// after closed_through. Zero = nothing closed.
func BooksOpenFrom(tx *gorm.DB) (time.Time, error) {
	ct, err := BooksClosedThrough(tx)
	if err != nil || ct == "" {
		return time.Time{}, err
	}
	return OpenFromDate(ct)
}

// OpenFromDate turns a closed_through date into the first open instant.
func OpenFromDate(closedThrough string) (time.Time, error) {
	d, err := time.ParseInLocation(ClosedThroughLayout, closedThrough, time.Local)
	if err != nil {
		return time.Time{}, err
	}
	return d.AddDate(0, 0, 1), nil
}

// ErrPeriodClosed is the typed finance.period_closed refusal (docs/errors.md,
// card E4): it carries the last closed day and the date that was refused, so
// the screen can say "the books are closed through 30 Nov 2026".
func ErrPeriodClosed(openFrom, at time.Time) *connect.Error {
	closed := openFrom.AddDate(0, 0, -1)
	return errs.New(connect.CodeFailedPrecondition, "finance.period_closed", &financeifacev1.FinanceServiceErr{
		Error: &financeifacev1.FinanceServiceErr_PeriodClosed{PeriodClosed: &financeifacev1.PeriodClosedErr{
			ClosedThroughUnix: closed.Unix(), DateUnix: at.Unix(),
		}},
	})
}

// RefuseClosedPeriod refuses a hand posting dated inside the closed period:
// finance.period_closed.
func RefuseClosedPeriod(tx *gorm.DB, at time.Time) error {
	openFrom, err := BooksOpenFrom(tx)
	if err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	if !openFrom.IsZero() && at.Before(openFrom) {
		return ErrPeriodClosed(openFrom, at)
	}
	return nil
}
