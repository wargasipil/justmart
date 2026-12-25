package db

import (
	"context"
	"log/slog"
	"strings"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"

	"github.com/justmart/backend/internal/config"
)

func Open(cfg *config.Config) (*gorm.DB, error) {
	if cfg.Database.IsSQLite() {
		return openSQLiteRetrying(cfg)
	}
	return openPostgres(cfg)
}

// SQLite open retries. A start right after the previous process was killed
// (Windows: during the pre-upgrade VACUUM INTO backup) can fail once with
// "disk I/O error (1546)" (SQLITE_IOERR_TRUNCATE) while Windows still holds
// the dead process's file handle; the file is intact and opens a second
// later. Retrying here means a shop never has to start the app twice.
var (
	sqliteOpen         = openSQLite
	sqliteOpenAttempts = 6
	sqliteOpenWait     = 750 * time.Millisecond
)

func openSQLiteRetrying(cfg *config.Config) (*gorm.DB, error) {
	var err error
	for attempt := 1; ; attempt++ {
		var gormDB *gorm.DB
		gormDB, err = sqliteOpen(cfg)
		if err == nil {
			if attempt > 1 {
				slog.Info("sqlite opened after a retry", "attempt", attempt)
			}
			return gormDB, nil
		}
		if !transientSQLiteOpenError(err) || attempt >= sqliteOpenAttempts {
			return nil, err
		}
		slog.Warn("sqlite open failed, retrying", "attempt", attempt, "wait", sqliteOpenWait.String(), "error", err)
		time.Sleep(sqliteOpenWait)
	}
}

// transientSQLiteOpenError reports an error worth one more try: the I/O
// error family (SQLITE_IOERR, extended codes like 1546) and a busy/locked
// file. Anything else (a bad path, a corrupt file) fails at once.
func transientSQLiteOpenError(err error) bool {
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "disk i/o error") ||
		strings.Contains(msg, "database is locked") ||
		strings.Contains(msg, "sqlite_busy")
}

func openPostgres(cfg *config.Config) (*gorm.DB, error) {
	gormDB, err := gorm.Open(postgres.Open(cfg.Database.DSN()), &gorm.Config{})
	if err != nil {
		return nil, err
	}
	sqlDB, err := gormDB.DB()
	if err != nil {
		return nil, err
	}
	if err := sqlDB.PingContext(context.Background()); err != nil {
		return nil, err
	}
	return gormDB, nil
}

func openSQLite(cfg *config.Config) (*gorm.DB, error) {
	gormDB, err := gorm.Open(sqlite.Open(cfg.Database.SQLiteDSN()), &gorm.Config{})
	if err != nil {
		return nil, err
	}
	sqlDB, err := gormDB.DB()
	if err != nil {
		return nil, err
	}
	// SQLite is a single-writer engine. Pinning the pool to one connection makes
	// every write transaction strictly serial, which is exactly what the
	// stock-consuming paths need now that FOR UPDATE row locks are no-ops on
	// SQLite (see service.rowLock). For a single-PC turnkey deploy throughput is
	// a non-issue; correctness (no oversell, no "database is locked") is.
	sqlDB.SetMaxOpenConns(1)
	if err := sqlDB.PingContext(context.Background()); err != nil {
		_ = sqlDB.Close()
		return nil, err
	}
	// Postgres fills UUID primary keys via the gen_random_uuid() column default;
	// SQLite has no such function, so generate ids application-side before insert.
	if err := registerUUIDDefault(gormDB); err != nil {
		return nil, err
	}
	return gormDB, nil
}

func MustOpen(cfg *config.Config) *gorm.DB {
	db, err := Open(cfg)
	if err != nil {
		panic(err)
	}
	return db
}
