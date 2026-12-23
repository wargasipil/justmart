package upgrade

import (
	"context"
	"fmt"

	"gorm.io/gorm"
)

// resetFresh empties the schema a cut-off FIRST install left half-made, so the
// migrations can start again from nothing. The marker said the database was
// empty when the install began; this still refuses to drop anything once the
// tables a shop writes to hold a row (someone used the database since).
func resetFresh(ctx context.Context, gormDB *gorm.DB, driver string) error {
	db := gormDB.WithContext(ctx)
	var tables []string
	q := `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`
	if driver != "sqlite" {
		q = `SELECT table_name FROM information_schema.tables
			WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'`
	}
	if err := db.Raw(q).Scan(&tables).Error; err != nil {
		return err
	}
	has := map[string]bool{}
	for _, t := range tables {
		has[t] = true
	}
	for _, t := range []string{"products", "sales", "purchase_orders", "customers", "suppliers"} {
		if !has[t] {
			continue
		}
		var n int64
		if err := db.Raw(`SELECT COUNT(*) FROM ` + quote(t)).Scan(&n).Error; err != nil {
			return err
		}
		if n > 0 {
			return fmt.Errorf("the half-installed database already holds data (%s has %d rows); not resetting it", t, n)
		}
	}
	sqlDB, err := gormDB.DB()
	if err != nil {
		return err
	}
	conn, err := sqlDB.Conn(ctx)
	if err != nil {
		return err
	}
	defer conn.Close()
	if driver == "sqlite" {
		if _, err := conn.ExecContext(ctx, `PRAGMA foreign_keys = OFF`); err != nil {
			return err
		}
		defer func() { _, _ = conn.ExecContext(context.WithoutCancel(ctx), `PRAGMA foreign_keys = ON`) }()
	}
	for _, t := range tables {
		stmt := `DROP TABLE IF EXISTS ` + quote(t)
		if driver != "sqlite" {
			stmt += ` CASCADE`
		}
		if _, err := conn.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("drop %s: %w", t, err)
		}
	}
	return nil
}

func quote(s string) string {
	out := []byte{'"'}
	for i := 0; i < len(s); i++ {
		if s[i] == '"' {
			out = append(out, '"')
		}
		out = append(out, s[i])
	}
	return string(append(out, '"'))
}
