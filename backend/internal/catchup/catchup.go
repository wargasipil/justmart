// Package catchup brings the event-fed tables (the analytic report tables and Keuangan) up to date with what a build
// WITHOUT the event bus wrote to this database: v1.7.0 after Pengaturan ▸ Pembaruan ▸ Kembalikan (RevertUpdate), the
// automatic return to justmart.exe.bak after a failed upgrade, or an older exe started by hand. Such a build sells,
// refunds, receives and counts stock with no outbox event, and when the shop goes forward again there is no migration
// to run, so nothing else would ever fold those rows (docs/upgrade.md "Going back and forward again").
//
// Run is called at every boot (and after a restore), after the report builds and before the bus starts. It works out
// the last moment a build with the bus is known to have run on this database (the mark), and announces every change
// made after it, inside ONE transaction that also moves the mark to now: a crash halfway leaves everything as it was
// and the next boot does it again; once committed, the next boot finds nothing. Every handler the events reach is
// idempotent (report cells are recomputed sums; Keuangan posts once per kind, sale and account), so announcing a
// change twice never doubles a figure.
package catchup

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"gorm.io/gorm"

	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/sale"
	"github.com/justmart/backend/internal/service/stock"
)

// The mark is compared to the millisecond (common.FracEpochExpr). A build with the bus stamps a sale, a refund or a
// ledger row BEFORE it writes the event that announces it, in the same transaction, so nothing it wrote is after the
// mark; an older build's rows all are (going back means a restart). A purchase order's or a lot's updated_at can be
// stamped a moment after its event: announcing those again is harmless (their folds recompute), so they get no slack.

// Result is what one Run found and announced.
type Result struct {
	Mark  time.Time // the last moment a build with the bus is known to have run here (zero = none)
	Sale  sale.CatchUpResult
	Stock stock.CatchUpResult
}

// Any reports whether Run found anything an older build wrote.
func (r Result) Any() bool { return r.Sale.Any() || r.Stock.Any() }

// Run brings the event-fed tables up to date with what an older build wrote after the mark (package doc).
func Run(ctx context.Context, db *gorm.DB) (Result, error) {
	start := time.Now()
	var res Result
	mark, err := Mark(ctx, db)
	if err != nil {
		return res, fmt.Errorf("catch-up: %w", err)
	}
	res.Mark = mark
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if !mark.IsZero() {
			// One millisecond past the mark: SQLite keeps a moment to the millisecond, as a float that is off by
			// some microseconds, so a row stamped AT the mark must not read as after it.
			after := mark.Add(time.Millisecond)
			var err error
			if res.Sale, err = sale.CatchUp(tx, after); err != nil {
				return err
			}
			if res.Stock, err = stock.CatchUp(tx, after); err != nil {
				return err
			}
		}
		return common.SetEventsCaughtUpAt(ctx, tx, time.Now())
	})
	if err != nil {
		return res, fmt.Errorf("catch-up: %w", err)
	}
	if res.Any() {
		slog.Info("caught up with changes an older build made (after going back to it)",
			"since", mark.Format(time.RFC3339),
			"sales", res.Sale.Sales, "refunds", res.Sale.Refunds, "lots", res.Sale.Lots,
			"stock_movements", res.Stock.Movements, "cancelled_receipts", res.Stock.VoidedReceipts,
			"ledger_rebuilt", res.Stock.LedgerRebuilt, "purchase_orders", res.Stock.Orders,
			"took_ms", time.Since(start).Milliseconds())
	}
	return res, nil
}

// Mark is the last moment a build with the event bus is known to have run on db: the latest of the last boot's
// catch-up (common.SetEventsCaughtUpAt), the newest outbox event (every write the bus announces lands one in the same
// transaction) and the newest report build (a first boot builds them from the whole history). Zero when none exists:
// nothing of this build's has run here yet.
func Mark(ctx context.Context, db *gorm.DB) (time.Time, error) {
	db = db.WithContext(ctx)
	mark, err := common.GetEventsCaughtUpAt(ctx, db)
	if err != nil {
		return time.Time{}, err
	}
	var newest []events.Outbox
	if err := db.Select("id, created_at").Order("id DESC").Limit(1).Find(&newest).Error; err != nil {
		return time.Time{}, err
	}
	if len(newest) > 0 && newest[0].CreatedAt.After(mark) {
		mark = newest[0].CreatedAt
	}
	var builds []time.Time
	if err := db.Table("analytic_report_builds").Order("built_at DESC").Limit(1).Pluck("built_at", &builds).Error; err != nil {
		return time.Time{}, err
	}
	if len(builds) > 0 && builds[0].After(mark) {
		mark = builds[0]
	}
	return mark, nil
}
