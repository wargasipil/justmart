package backup_test

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"testing"

	"github.com/stretchr/testify/require"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"

	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/config"
	"github.com/justmart/backend/internal/db"
	"github.com/justmart/backend/internal/dbmigrate"
	"github.com/justmart/backend/internal/maintenance"
	"github.com/justmart/backend/internal/model"
	backupsvc "github.com/justmart/backend/internal/service/backup"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/servicetest"
)

// restoreEnv is a database a restore may replace.
//
// SQLite: the usual throwaway file. Postgres: a throwaway DATABASE of its own,
// never the per-test schema servicetest hands out — a Postgres restore swaps
// whole databases by renaming them, and the per-test schemas live inside the
// shared dev database, which must never be renamed or replaced by a test.
func restoreEnv(t *testing.T) (*gorm.DB, *config.Config) {
	t.Helper()
	cfg := servicetest.NewConfig(t)
	if cfg.Database.IsSQLite() {
		return servicetest.NewDB(t, cfg), cfg
	}
	requirePGDumpOrSkip(t, cfg)
	var b [4]byte
	_, _ = rand.Read(b[:])
	name := "jm_restore_test_" + hex.EncodeToString(b[:])
	adminCfg := cfg.Database
	adminCfg.Name = "postgres"
	admin, err := gorm.Open(postgres.Open(adminCfg.DSN()), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, admin.Exec(`CREATE DATABASE "`+name+`"`).Error)
	cfg.Database.Name = name
	gormDB, err := db.Open(cfg)
	require.NoError(t, err)
	sqlDB, err := gormDB.DB()
	require.NoError(t, err)
	require.NoError(t, dbmigrate.Run(sqlDB, "postgres"))
	t.Cleanup(func() {
		_ = sqlDB.Close()
		var leftovers []string
		admin.Raw(`SELECT datname FROM pg_database WHERE datname LIKE ?`, name+"%").Scan(&leftovers)
		for _, d := range leftovers {
			_ = admin.Exec(`DROP DATABASE IF EXISTS "` + d + `" WITH (FORCE)`).Error
		}
		if a, err := admin.DB(); err == nil {
			_ = a.Close()
		}
	})
	return gormDB, cfg
}

// restoreService is a backup service wired like the server's (gate + issuer).
func restoreService(t *testing.T, gormDB *gorm.DB, cfg *config.Config) (*backupsvc.Backups, *auth.Issuer, string) {
	t.Helper()
	dir := t.TempDir()
	svc := backupsvc.NewBackupServiceWithDir(gormDB, cfg, dir)
	issuer := &auth.Issuer{Secret: []byte("test-secret"), TTL: 3600e9}
	svc.SetRuntime(maintenance.NewGate(), issuer)
	require.NoError(t, common.SetAppTitle(context.Background(), gormDB, "Apotek Sehat"))
	return svc, issuer, dir
}

// snapshot is the shop data a restore must bring back exactly: customers and
// warehouses (rows the tests change) as JSON, ordered by id.
func snapshot(t *testing.T, gormDB *gorm.DB) string {
	t.Helper()
	var customers []model.Customer
	require.NoError(t, gormDB.Order("id").Find(&customers).Error)
	var warehouses []model.Warehouse
	require.NoError(t, gormDB.Order("id").Find(&warehouses).Error)
	for i := range customers { // timestamps: compare at second precision across engines
		customers[i].CreatedAt = customers[i].CreatedAt.UTC().Truncate(1e9)
		customers[i].UpdatedAt = customers[i].UpdatedAt.UTC().Truncate(1e9)
	}
	for i := range warehouses {
		warehouses[i].CreatedAt = warehouses[i].CreatedAt.UTC().Truncate(1e9)
		warehouses[i].UpdatedAt = warehouses[i].UpdatedAt.UTC().Truncate(1e9)
	}
	b, err := json.Marshal(map[string]any{"customers": customers, "warehouses": warehouses})
	require.NoError(t, err)
	return string(b)
}

func addCustomers(t *testing.T, gormDB *gorm.DB, names ...string) {
	t.Helper()
	for _, n := range names {
		require.NoError(t, gormDB.Create(&model.Customer{Name: n, Phone: fmt.Sprintf("08%d", len(n))}).Error)
	}
}
