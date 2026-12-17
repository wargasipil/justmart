package devshop

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"

	"github.com/justmart/backend/internal/service/sale"
	"github.com/justmart/backend/internal/service/stock"
)

// backdate moves the seeded history into the past, with the server stopped
// and every event applied. Each row keeps its own textual shape: a timestamp
// is read back as time.Time, moved, and written through the same driver that
// wrote it (no SQL date arithmetic, which differs per engine and returns NULL
// on SQLite for GORM's seven fractional digits). DATE columns move by whole
// calendar days.
func backdate(ctx context.Context, db *gorm.DB, s *seeder) error {
	return db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		catalogAt := s.at(-HistoryDays-4, 9, 0)
		for _, t := range []struct {
			table string
			cols  []string
		}{
			{"products", []string{"created_at", "updated_at"}},
			{"product_units", []string{"created_at", "updated_at"}},
			{"product_prices", []string{"effective_from", "created_at"}},
			{"product_unit_prices", []string{"effective_from", "created_at"}},
			{"product_tier_prices", []string{"effective_from", "created_at"}},
			{"product_price_tiers", []string{"created_at", "updated_at"}},
			{"suppliers", []string{"created_at", "updated_at"}},
			{"customers", []string{"created_at", "updated_at"}},
			{"warehouses", []string{"created_at", "updated_at"}},
		} {
			if err := setAll(tx, t.table, "1 = 1", nil, t.cols, catalogAt); err != nil {
				return err
			}
		}

		for _, o := range s.orders {
			if err := backdateOrder(tx, o); err != nil {
				return fmt.Errorf("order %s: %w", o.id, err)
			}
		}
		if err := refoldLastRestocks(tx); err != nil {
			return err
		}
		if t := s.transfer; t != nil {
			var at time.Time
			if err := tx.Raw("SELECT created_at FROM stock_transfers WHERE id = ?", t.id).Row().Scan(&at); err != nil {
				return err
			}
			d := t.created.Sub(at)
			if err := shift(tx, "stock_transfers", "id = ?", []any{t.id}, []string{"created_at"}, nil, d); err != nil {
				return err
			}
			if err := shift(tx, "stock_movements", "transfer_id = ?", []any{t.id}, []string{"created_at"}, nil, d); err != nil {
				return err
			}
		}
		for _, r := range s.sales {
			if err := backdateSale(tx, r); err != nil {
				return fmt.Errorf("sale %s: %w", r.id, err)
			}
		}
		// The analytic report tables were folded as the events arrived, i.e.
		// all on today. Dropping the build marks makes EnsureReports rebuild
		// them from the moved history (the documented rebuild trigger).
		return tx.Exec("DELETE FROM analytic_report_builds").Error
	})
}

func backdateSale(tx *gorm.DB, r *saleRec) error {
	var done sql.NullTime
	if err := tx.Raw("SELECT completed_at FROM sales WHERE id = ?", r.id).Row().Scan(&done); err != nil {
		return err
	}
	if !done.Valid {
		return fmt.Errorf("not completed")
	}
	d := r.target.Sub(done.Time)
	items := "sale_item_id IN (SELECT id FROM sale_items WHERE sale_id = ?)"
	steps := []error{
		shift(tx, "sales", "id = ?", []any{r.id}, []string{"created_at", "updated_at", "completed_at"}, nil, d),
		shift(tx, "sale_items", "sale_id = ?", []any{r.id}, []string{"created_at"}, nil, d),
		shift(tx, "stock_movements", items+" AND type <> 'RETURN'", []any{r.id}, []string{"created_at"}, nil, d),
		shift(tx, "financial_account_entries", "sale_id = ? AND sale_payment_id IS NULL AND amount >= 0", []any{r.id}, []string{"occurred_at", "created_at"}, nil, d),
	}
	if r.credit {
		steps = append(steps, tx.Exec("UPDATE sales SET due_date = ? WHERE id = ?", r.target.AddDate(0, 0, r.dueInDays).Format("2006-01-02"), r.id).Error)
	}
	if !r.refundAt.IsZero() {
		steps = append(steps,
			setAll(tx, "sales", "id = ?", []any{r.id}, []string{"refunded_at", "updated_at"}, r.refundAt),
			setAll(tx, "stock_movements", items+" AND type = 'RETURN'", []any{r.id}, []string{"created_at"}, r.refundAt),
			setAll(tx, "financial_account_entries", "sale_id = ? AND sale_payment_id IS NULL AND amount < 0", []any{r.id}, []string{"occurred_at", "created_at"}, r.refundAt),
		)
	}
	if !r.payAt.IsZero() {
		pays := "SELECT id FROM sale_payments WHERE sale_id = ?"
		steps = append(steps,
			setAll(tx, "sale_payments", "sale_id = ?", []any{r.id}, []string{"paid_at", "created_at"}, r.payAt),
			setAll(tx, "financial_account_entries", "sale_payment_id IN ("+pays+")", []any{r.id}, []string{"occurred_at", "created_at"}, r.payAt),
		)
	}
	for _, err := range steps {
		if err != nil {
			return err
		}
	}
	return nil
}

func backdateOrder(tx *gorm.DB, o *orderRec) error {
	var created time.Time
	if err := tx.Raw("SELECT created_at FROM purchase_orders WHERE id = ?", o.id).Row().Scan(&created); err != nil {
		return err
	}
	d := o.created.Sub(created)
	if err := shift(tx, "purchase_orders", "id = ?", []any{o.id}, []string{"created_at", "updated_at", "sent_at"}, nil, d); err != nil {
		return err
	}
	if o.arrival.IsZero() {
		return nil
	}
	// A paid-off order closed when its last payment landed (arrival + 5 days).
	if err := setAll(tx, "purchase_orders", "id = ? AND closed_at IS NOT NULL", []any{o.id}, []string{"closed_at"}, o.arrival.AddDate(0, 0, 5)); err != nil {
		return err
	}
	var rcAt time.Time
	if err := tx.Raw("SELECT created_at FROM purchase_receipts WHERE purchase_order_id = ? ORDER BY created_at LIMIT 1", o.id).Row().Scan(&rcAt); err != nil {
		return err
	}
	a := o.arrival.Sub(rcAt)
	days := calendarDays(rcAt, o.arrival)
	receipts := "SELECT id FROM purchase_receipts WHERE purchase_order_id = ?"
	batches := "SELECT batch_id FROM purchase_receipt_items WHERE purchase_receipt_id IN (" + receipts + ")"
	for _, err := range []error{
		shift(tx, "purchase_receipts", "purchase_order_id = ?", []any{o.id}, []string{"created_at"}, []string{"received_at"}, a, days),
		shift(tx, "purchase_receipt_items", "purchase_receipt_id IN ("+receipts+")", []any{o.id}, []string{"created_at"}, nil, a),
		shift(tx, "batches", "id IN ("+batches+")", []any{o.id}, []string{"created_at", "updated_at"}, []string{"received_at"}, a, days),
		shift(tx, "stock_movements", "type = 'PURCHASE' AND batch_id IN ("+batches+")", []any{o.id}, []string{"created_at"}, nil, a),
		shift(tx, "product_restock_logs", "receipt_id IN ("+receipts+")", []any{o.id}, []string{"restock_created_at"}, nil, d),
		shift(tx, "product_restock_logs", "receipt_id IN ("+receipts+")", []any{o.id}, []string{"restock_arrived_at", "created_at"}, nil, a),
	} {
		if err != nil {
			return err
		}
	}
	return nil
}

// refoldLastRestocks sets each (warehouse, product, supplier) "last restock"
// row to its newest log, now that the logs moved.
func refoldLastRestocks(tx *gorm.DB) error {
	rows, err := tx.Raw("SELECT warehouse_id, product_id, supplier_id, restock_created_at, restock_arrived_at FROM product_restock_logs ORDER BY restock_arrived_at").Rows()
	if err != nil {
		return err
	}
	type last struct{ created, arrived time.Time }
	latest := map[[3]string]last{}
	for rows.Next() {
		var k [3]string
		var l last
		if err := rows.Scan(&k[0], &k[1], &k[2], &l.created, &l.arrived); err != nil {
			rows.Close()
			return err
		}
		latest[k] = l
	}
	rows.Close()
	for k, l := range latest {
		if err := tx.Exec("UPDATE product_last_restocks SET last_created_at = ?, last_arrived_at = ?, updated_at = ? WHERE warehouse_id = ? AND product_id = ? AND supplier_id = ?",
			l.created, l.arrived, l.arrived, k[0], k[1], k[2]).Error; err != nil {
			return err
		}
	}
	return nil
}

// shift moves the timestamp columns ts by d and the DATE columns dates by
// days[0] calendar days, on every row matching where.
func shift(tx *gorm.DB, table, where string, args []any, ts, dates []string, d time.Duration, days ...int) error {
	cols := append(append([]string{}, ts...), dates...)
	rows, err := tx.Raw("SELECT id, "+strings.Join(cols, ", ")+" FROM "+table+" WHERE "+where, args...).Rows()
	if err != nil {
		return err
	}
	type row struct {
		id   string
		vals []sql.NullTime
	}
	var all []row
	for rows.Next() {
		r := row{vals: make([]sql.NullTime, len(cols))}
		dst := []any{&r.id}
		for i := range r.vals {
			dst = append(dst, &r.vals[i])
		}
		if err := rows.Scan(dst...); err != nil {
			rows.Close()
			return fmt.Errorf("%s: %w", table, err)
		}
		all = append(all, r)
	}
	rows.Close()
	dd := 0
	if len(days) > 0 {
		dd = days[0]
	}
	for _, r := range all {
		var sets []string
		var vals []any
		for i, c := range cols {
			if !r.vals[i].Valid {
				continue
			}
			v := r.vals[i].Time
			if i < len(ts) {
				v = v.Add(d)
			} else {
				v = v.AddDate(0, 0, dd)
			}
			sets = append(sets, c+" = ?")
			vals = append(vals, v)
		}
		if len(sets) == 0 {
			continue
		}
		if err := tx.Exec("UPDATE "+table+" SET "+strings.Join(sets, ", ")+" WHERE id = ?", append(vals, r.id)...).Error; err != nil {
			return fmt.Errorf("%s: %w", table, err)
		}
	}
	return nil
}

// setAll sets cols to at on every row matching where.
func setAll(tx *gorm.DB, table, where string, args []any, cols []string, at time.Time) error {
	sets := make([]string, len(cols))
	vals := make([]any, 0, len(cols)+len(args))
	for i, c := range cols {
		sets[i] = c + " = ?"
		vals = append(vals, at)
	}
	return tx.Exec("UPDATE "+table+" SET "+strings.Join(sets, ", ")+" WHERE "+where, append(vals, args...)...).Error
}

// calendarDays is the number of local calendar days from a to b.
func calendarDays(a, b time.Time) int {
	ay, am, ad := a.In(time.Local).Date()
	by, bm, bd := b.In(time.Local).Date()
	return int(time.Date(by, bm, bd, 0, 0, 0, 0, time.UTC).Sub(time.Date(ay, am, ad, 0, 0, 0, 0, time.UTC)).Hours() / 24)
}

// rebuildReports rebuilds the analytic report tables from the moved history
// (what the next server boot would do), so the shop opens with correct charts.
func rebuildReports(ctx context.Context, db *gorm.DB) error {
	if _, err := sale.EnsureReports(ctx, db); err != nil {
		return fmt.Errorf("sale reports: %w", err)
	}
	if _, err := stock.EnsureReports(ctx, db); err != nil {
		return fmt.Errorf("stock reports: %w", err)
	}
	return nil
}

// waitOutbox waits until every outbox event has been applied by all its
// subscribers (Keuangan postings, report folds): the backdate pass moves the
// rows those events wrote, so they must exist first.
func waitOutbox(ctx context.Context, db *gorm.DB, limit time.Duration) error {
	deadline := time.Now().Add(limit)
	for {
		var n int64
		if err := db.WithContext(ctx).Raw("SELECT count(*) FROM event_outbox WHERE done_at IS NULL").Scan(&n).Error; err != nil {
			return err
		}
		if n == 0 {
			return nil
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("%d events still not applied after %s", n, limit)
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(time.Second):
		}
	}
}
