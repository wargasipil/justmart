package backup

import (
	"context"
	"database/sql"
	"fmt"

	backupifacev1 "github.com/justmart/backend/gen/backup_iface/v1"

	"github.com/justmart/backend/internal/dbmigrate"
)

// restoreSQLite replaces every table of the live database with the backup's,
// in ONE transaction on the pool's only connection (db.openSQLite pins
// MaxOpenConns to 1): everything else that wants the database waits behind
// it, and a failure anywhere rolls back to the data as it was. No file is
// swapped under an open handle (Windows would refuse it) and every service
// keeps its *gorm.DB.
//
// The backup may be at an older schema: its own CREATE statements build the
// tables, then the embedded migrations bring them up to this app's version.
func (s *Backups) restoreSQLite(ctx context.Context, src string) error {
	sqlDB, err := s.db.DB()
	if err != nil {
		return err
	}
	if err := s.copySQLite(ctx, sqlDB, src); err != nil {
		return err
	}
	s.setStep(backupifacev1.RestoreStep_RESTORE_STEP_MIGRATING)
	if err := dbmigrate.Run(sqlDB, "sqlite"); err != nil {
		return fmt.Errorf("migrate restored data: %w", err)
	}
	return nil
}

func (s *Backups) copySQLite(ctx context.Context, sqlDB *sql.DB, src string) (err error) {
	conn, err := sqlDB.Conn(ctx)
	if err != nil {
		return err
	}
	defer conn.Close()

	// foreign_keys cannot change inside a transaction: off for the copy (tables
	// are dropped and filled in any order), back on afterwards whatever happens.
	if _, err := conn.ExecContext(ctx, `PRAGMA foreign_keys = OFF`); err != nil {
		return err
	}
	defer func() {
		if _, ferr := conn.ExecContext(context.WithoutCancel(ctx), `PRAGMA foreign_keys = ON`); ferr != nil && err == nil {
			err = ferr
		}
	}()
	if _, err := conn.ExecContext(ctx, `ATTACH DATABASE ? AS src`, src); err != nil {
		return fmt.Errorf("attach backup: %w", err)
	}
	defer func() { _, _ = conn.ExecContext(context.WithoutCancel(ctx), `DETACH DATABASE src`) }()

	if _, err := conn.ExecContext(ctx, `BEGIN IMMEDIATE`); err != nil {
		return err
	}
	committed := false
	defer func() {
		if !committed {
			_, _ = conn.ExecContext(context.WithoutCancel(ctx), `ROLLBACK`)
		}
	}()

	type object struct{ typ, name, sql string }
	list := func(q string) ([]object, error) {
		rows, err := conn.QueryContext(ctx, q)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		var out []object
		for rows.Next() {
			var o object
			var sqlText sql.NullString
			if err := rows.Scan(&o.typ, &o.name, &sqlText); err != nil {
				return nil, err
			}
			o.sql = sqlText.String
			out = append(out, o)
		}
		return out, rows.Err()
	}

	// 1. Drop everything of the live schema (indexes and triggers go with
	//    their tables; views first, they may name tables).
	live, err := list(`SELECT type, name, sql FROM main.sqlite_master
		WHERE name NOT LIKE 'sqlite_%' AND type IN ('table','view')
		ORDER BY CASE type WHEN 'view' THEN 0 ELSE 1 END`)
	if err != nil {
		return err
	}
	for _, o := range live {
		stmt := `DROP TABLE main.` + quoteIdent(o.name)
		if o.typ == "view" {
			stmt = `DROP VIEW main.` + quoteIdent(o.name)
		}
		if _, err := conn.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("drop %s: %w", o.name, err)
		}
	}

	// 2. The backup's tables, their rows, then indexes, triggers (after the
	//    rows, so no trigger fires on the copy) and views.
	objs, err := list(`SELECT type, name, sql FROM src.sqlite_master
		WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'
		ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 WHEN 'trigger' THEN 2 ELSE 3 END, rowid`)
	if err != nil {
		return err
	}
	for _, o := range objs {
		if o.typ != "table" {
			continue
		}
		if _, err := conn.ExecContext(ctx, o.sql); err != nil {
			return fmt.Errorf("create %s: %w", o.name, err)
		}
		if _, err := conn.ExecContext(ctx,
			`INSERT INTO main.`+quoteIdent(o.name)+` SELECT * FROM src.`+quoteIdent(o.name)); err != nil {
			return fmt.Errorf("copy %s: %w", o.name, err)
		}
	}
	var hasSeq int
	if err := conn.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM src.sqlite_master WHERE name = 'sqlite_sequence'`).Scan(&hasSeq); err != nil {
		return err
	}
	if hasSeq > 0 {
		// Created with the first AUTOINCREMENT table above.
		if _, err := conn.ExecContext(ctx, `DELETE FROM main.sqlite_sequence`); err != nil {
			return err
		}
		if _, err := conn.ExecContext(ctx, `INSERT INTO main.sqlite_sequence SELECT * FROM src.sqlite_sequence`); err != nil {
			return err
		}
	}
	for _, o := range objs {
		if o.typ == "table" {
			continue
		}
		if _, err := conn.ExecContext(ctx, o.sql); err != nil {
			return fmt.Errorf("create %s %s: %w", o.typ, o.name, err)
		}
	}

	if _, err := conn.ExecContext(ctx, `COMMIT`); err != nil {
		return err
	}
	committed = true
	return nil
}

func quoteIdent(s string) string {
	out := []byte{'"'}
	for i := 0; i < len(s); i++ {
		if s[i] == '"' {
			out = append(out, '"')
		}
		out = append(out, s[i])
	}
	return string(append(out, '"'))
}
