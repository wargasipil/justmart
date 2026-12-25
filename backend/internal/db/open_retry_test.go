package db

import (
	"errors"
	"path/filepath"
	"testing"
	"time"

	"gorm.io/gorm"

	"github.com/justmart/backend/internal/config"
)

func sqliteCfg(t *testing.T) *config.Config {
	t.Helper()
	return &config.Config{Database: config.Database{Driver: "sqlite", Path: filepath.Join(t.TempDir(), "shop.db")}}
}

// stubOpen makes the first `fails` opens return err, then opens for real.
func stubOpen(t *testing.T, fails int, err error) *int {
	t.Helper()
	calls := 0
	prevOpen, prevWait := sqliteOpen, sqliteOpenWait
	sqliteOpen = func(cfg *config.Config) (*gorm.DB, error) {
		calls++
		if calls <= fails {
			return nil, err
		}
		return openSQLite(cfg)
	}
	sqliteOpenWait = time.Millisecond
	t.Cleanup(func() { sqliteOpen, sqliteOpenWait = prevOpen, prevWait })
	return &calls
}

// acceptance: UPG-12
func TestOpen_SQLiteRetriesTransientIOError(t *testing.T) {
	cfg := sqliteCfg(t)
	calls := stubOpen(t, 2, errors.New("disk I/O error (1546)"))

	gdb, err := Open(cfg)
	if err != nil {
		t.Fatalf("Open after two I/O errors: %v", err)
	}
	if *calls != 3 {
		t.Fatalf("attempts = %d, want 3", *calls)
	}
	var one int
	if err := gdb.Raw("SELECT 1").Scan(&one).Error; err != nil || one != 1 {
		t.Fatalf("query after retry: %v (%d)", err, one)
	}
	sqlDB, _ := gdb.DB()
	_ = sqlDB.Close()
}

// acceptance: UPG-12
func TestOpen_SQLiteGivesUpAfterTheLastAttempt(t *testing.T) {
	cfg := sqliteCfg(t)
	calls := stubOpen(t, 100, errors.New("disk I/O error (1546)"))

	if _, err := Open(cfg); err == nil {
		t.Fatal("want the I/O error after the last attempt")
	}
	if *calls != sqliteOpenAttempts {
		t.Fatalf("attempts = %d, want %d", *calls, sqliteOpenAttempts)
	}
}

// acceptance: UPG-12
func TestOpen_SQLiteDoesNotRetryOtherErrors(t *testing.T) {
	cfg := sqliteCfg(t)
	calls := stubOpen(t, 100, errors.New("file is not a database (26)"))

	if _, err := Open(cfg); err == nil {
		t.Fatal("want the error")
	}
	if *calls != 1 {
		t.Fatalf("attempts = %d, want 1 (no retry)", *calls)
	}
}
