package main

import (
	"context"
	"database/sql"
	"fmt"
	"strconv"
	"strings"
	"time"
)

// backdate moves the seeded history about a year into the past, with the
// v1.7.0 server stopped. Every API call stamped `now`; here each row gets its
// place in time: the catalog ~380 days ago, the opening restock 370, sales
// spread over the year, later orders in the last weeks. Timestamps are read
// back as time.Time and moved (no engine-specific date SQL); DATE columns are
// written as YYYY-MM-DD text.
func backdate(ctx context.Context, db *sql.DB, driver string, s *seeder) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback() //nolint:errcheck // no-op after Commit
	b := &mover{ctx: ctx, tx: tx, pg: driver == "postgres", now: time.Now()}

	catalog := b.daysAgo(380, 9)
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
		{"manufacturers", []string{"created_at", "updated_at"}},
		{"customers", []string{"created_at", "updated_at"}},
		{"warehouses", []string{"created_at", "updated_at"}},
		{"users", []string{"created_at", "updated_at"}},
	} {
		if err := b.setAll(t.table, "1 = 1", nil, t.cols, catalog); err != nil {
			return err
		}
	}

	for _, o := range s.orders {
		if err := b.order(o); err != nil {
			return fmt.Errorf("order %s: %w", o.id, err)
		}
	}
	if err := b.refoldLastRestocks(); err != nil {
		return err
	}
	// Hand-made lots (the soon-to-be expired ones): their received date came
	// from the API; move their rows and opening movement to it, and their
	// expiry into the past.
	for i, id := range s.expiredBatches {
		at := b.daysAgo(200-50*i, 10)
		if err := b.setAll("batches", "id = ?", []any{id}, []string{"created_at", "updated_at"}, at); err != nil {
			return err
		}
		if err := b.setAll("stock_movements", "batch_id = ? AND type <> 'SALE'", []any{id}, []string{"created_at"}, at); err != nil {
			return err
		}
		if err := b.exec("UPDATE batches SET expiry_date = ? WHERE id = ?", b.date(10+i*5), id); err != nil {
			return err
		}
	}
	if s.transferID != "" {
		at := b.daysAgo(200, 14)
		if err := b.setAll("stock_transfers", "id = ?", []any{s.transferID}, []string{"created_at"}, at); err != nil {
			return err
		}
		if err := b.setAll("stock_movements", "transfer_id = ?", []any{s.transferID}, []string{"created_at"}, at); err != nil {
			return err
		}
	}
	for _, r := range s.sales {
		if err := b.sale(r); err != nil {
			return fmt.Errorf("sale %s: %w", r.id, err)
		}
	}
	if s.voidedID != "" {
		if err := b.setAll("sales", "id = ?", []any{s.voidedID}, []string{"created_at", "updated_at"}, b.daysAgo(50, 11)); err != nil {
			return err
		}
		if err := b.setAll("sale_items", "sale_id = ?", []any{s.voidedID}, []string{"created_at"}, b.daysAgo(50, 11)); err != nil {
			return err
		}
	}
	if s.stocktakeID != "" {
		at := b.daysAgo(100, 18)
		if err := b.setAll("stocktake_sessions", "id = ?", []any{s.stocktakeID}, []string{"created_at", "completed_at"}, at); err != nil {
			return err
		}
		if err := b.setAll("stock_movements", "stocktake_line_id IN (SELECT id FROM stocktake_lines WHERE session_id = ?)", []any{s.stocktakeID}, []string{"created_at"}, at); err != nil {
			return err
		}
	}
	// Prescriptions were created when the seed ran; their own dates (issued /
	// expires) came from the API.
	if err := b.exec("UPDATE prescriptions SET created_at = ?, updated_at = ?", b.daysAgo(40, 15), b.daysAgo(40, 15)); err != nil {
		return err
	}
	// Sessions of the seed run are not part of the fixture.
	if err := b.exec("DELETE FROM refresh_tokens"); err != nil {
		return err
	}
	return tx.Commit()
}

type mover struct {
	ctx context.Context
	tx  *sql.Tx
	pg  bool
	now time.Time
}

func (b *mover) daysAgo(days, hour int) time.Time {
	y, m, d := b.now.Date()
	return time.Date(y, m, d-days, hour, 0, 0, 0, time.Local)
}

func (b *mover) date(daysAgo int) string { return b.daysAgo(daysAgo, 0).Format("2006-01-02") }

// q turns ? placeholders into $n for Postgres.
func (b *mover) q(s string) string {
	if !b.pg {
		return s
	}
	var out strings.Builder
	n := 0
	for _, r := range s {
		if r == '?' {
			n++
			out.WriteString("$" + strconv.Itoa(n))
			continue
		}
		out.WriteRune(r)
	}
	return out.String()
}

func (b *mover) exec(q string, args ...any) error {
	_, err := b.tx.ExecContext(b.ctx, b.q(q), args...)
	if err != nil {
		return fmt.Errorf("%s: %w", q, err)
	}
	return nil
}

func (b *mover) setAll(table, where string, args []any, cols []string, at time.Time) error {
	sets := make([]string, len(cols))
	vals := make([]any, 0, len(cols)+len(args))
	for i, c := range cols {
		sets[i] = c + " = ?"
		vals = append(vals, at)
	}
	return b.exec("UPDATE "+table+" SET "+strings.Join(sets, ", ")+" WHERE "+where, append(vals, args...)...)
}

// shift moves timestamp columns by d on every row matching where.
func (b *mover) shift(table, where string, args []any, cols []string, d time.Duration) error {
	rows, err := b.tx.QueryContext(b.ctx, b.q("SELECT id, "+strings.Join(cols, ", ")+" FROM "+table+" WHERE "+where), args...)
	if err != nil {
		return fmt.Errorf("%s: %w", table, err)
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
	for _, r := range all {
		var sets []string
		var vals []any
		for i, c := range cols {
			if !r.vals[i].Valid {
				continue
			}
			sets = append(sets, c+" = ?")
			vals = append(vals, r.vals[i].Time.Add(d))
		}
		if len(sets) == 0 {
			continue
		}
		if err := b.exec("UPDATE "+table+" SET "+strings.Join(sets, ", ")+" WHERE id = ?", append(vals, r.id)...); err != nil {
			return err
		}
	}
	return nil
}

func (b *mover) sale(r *saleRec) error {
	var done sql.NullTime
	if err := b.tx.QueryRowContext(b.ctx, b.q("SELECT completed_at FROM sales WHERE id = ?"), r.id).Scan(&done); err != nil {
		return err
	}
	if !done.Valid {
		return fmt.Errorf("not completed")
	}
	target := b.daysAgo(r.daysAgo, r.hour).Add(time.Duration(len(r.id)%50) * time.Minute)
	d := target.Sub(done.Time)
	items := "sale_item_id IN (SELECT id FROM sale_items WHERE sale_id = ?)"
	if err := b.shift("sales", "id = ?", []any{r.id}, []string{"created_at", "updated_at", "completed_at"}, d); err != nil {
		return err
	}
	if err := b.shift("sale_items", "sale_id = ?", []any{r.id}, []string{"created_at"}, d); err != nil {
		return err
	}
	if err := b.shift("stock_movements", items+" AND type = 'SALE'", []any{r.id}, []string{"created_at"}, d); err != nil {
		return err
	}
	if r.refunded {
		back := target.Add(2 * time.Hour)
		if err := b.setAll("sales", "id = ?", []any{r.id}, []string{"refunded_at", "updated_at"}, back); err != nil {
			return err
		}
		if err := b.setAll("stock_movements", items+" AND type = 'RETURN'", []any{r.id}, []string{"created_at"}, back); err != nil {
			return err
		}
	}
	return nil
}

func (b *mover) order(o *orderRec) error {
	var created time.Time
	if err := b.tx.QueryRowContext(b.ctx, b.q("SELECT created_at FROM purchase_orders WHERE id = ?"), o.id).Scan(&created); err != nil {
		return err
	}
	d := b.daysAgo(o.createdDaysAgo, 10).Sub(created)
	if err := b.shift("purchase_orders", "id = ?", []any{o.id}, []string{"created_at", "updated_at", "sent_at"}, d); err != nil {
		return err
	}
	if o.receivedDaysAgo < 0 {
		return nil
	}
	arrival := b.daysAgo(o.receivedDaysAgo, 11)
	if err := b.setAll("purchase_orders", "id = ? AND closed_at IS NOT NULL", []any{o.id}, []string{"closed_at"}, arrival.AddDate(0, 0, 5)); err != nil {
		return err
	}
	receipts := "SELECT id FROM purchase_receipts WHERE purchase_order_id = ?"
	batches := "SELECT batch_id FROM purchase_receipt_items WHERE purchase_receipt_id IN (" + receipts + ")"
	for _, step := range []struct {
		table, where string
		cols         []string
	}{
		{"purchase_receipts", "purchase_order_id = ?", []string{"created_at"}},
		{"purchase_receipt_items", "purchase_receipt_id IN (" + receipts + ")", []string{"created_at"}},
		{"batches", "id IN (" + batches + ")", []string{"created_at", "updated_at"}},
		{"stock_movements", "type = 'PURCHASE' AND batch_id IN (" + batches + ")", []string{"created_at"}},
		{"product_restock_logs", "receipt_id IN (" + receipts + ")", []string{"restock_arrived_at", "created_at"}},
	} {
		if err := b.setAll(step.table, step.where, []any{o.id}, step.cols, arrival); err != nil {
			return err
		}
	}
	return b.setAll("product_restock_logs", "receipt_id IN ("+receipts+")", []any{o.id}, []string{"restock_created_at"}, b.daysAgo(o.createdDaysAgo, 10))
}

// refoldLastRestocks points each "last restock" row at its newest log.
func (b *mover) refoldLastRestocks() error {
	rows, err := b.tx.QueryContext(b.ctx, "SELECT warehouse_id, product_id, supplier_id, restock_created_at, restock_arrived_at FROM product_restock_logs ORDER BY restock_arrived_at")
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
		if err := b.exec("UPDATE product_last_restocks SET last_created_at = ?, last_arrived_at = ?, updated_at = ? WHERE warehouse_id = ? AND product_id = ? AND supplier_id = ?",
			l.created, l.arrived, l.arrived, k[0], k[1], k[2]); err != nil {
			return err
		}
	}
	return nil
}
