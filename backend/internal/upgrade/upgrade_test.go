package upgrade_test

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	backupv1 "github.com/justmart/backend/gen/backup_iface/v1"
	"github.com/justmart/backend/internal/business"
	"github.com/justmart/backend/internal/dbmigrate"
	"github.com/justmart/backend/internal/upgrade"
	"github.com/justmart/backend/migrations"
)

func markerPath(s *shop) string  { return upgrade.MarkerPath(s.cfg, s.cfg.Backup.Directory) }
func failurePath(s *shop) string { return upgrade.FailurePath(s.cfg, s.cfg.Backup.Directory) }

// acceptance: UPG-1, UPG-2
// A v1.7.0 shop (pharmacy, and retail with a leftover apoteker) boots the new
// release on the real app graph: every row it had is still there and
// unchanged, every user still signs in, the new tables exist, the rebuilt
// report tables add up to the shop's history, the business type comes from
// the stored setting into config.yaml, and the pre-upgrade backup is listed.
func TestUpgradeFromV170(t *testing.T) {
	for _, tc := range []struct {
		typ      string
		business business.Type
	}{
		{"pharmacy", business.Pharmacy},
		{"retail", business.Retail},
	} {
		t.Run(tc.typ, func(t *testing.T) {
			s := newShop(t, tc.typ)
			g := s.open(t)
			require.EqualValues(t, fromSchema, version(t, g, s.driver), "the fixture is a v1.7.0 database")
			before := snapshot(t, g)
			beforeSettings := settings(t, g)
			beforeTables := tables(t, g, s.driver)

			start := time.Now()
			app, base := s.boot(t, "v2.0.0")
			t.Logf("first boot on the %s fixture: %s", tc.typ, time.Since(start).Round(time.Millisecond))

			// Every pre-existing row is there and unchanged.
			after := snapshot(t, app.DB)
			for k, v := range before {
				require.Equal(t, v, after[k], "table data %q changed by the upgrade", k)
			}
			afterSettings := settings(t, app.DB)
			for k, v := range beforeSettings {
				require.Equal(t, v, afterSettings[k], "app setting %q changed by the upgrade", k)
			}
			afterTables := tables(t, app.DB, s.driver)
			for _, name := range beforeTables {
				require.Contains(t, afterTables, name, "table %s lost by the upgrade", name)
			}

			// Schema at this binary's newest; the new tables exist.
			require.EqualValues(t, dbmigrate.LatestVersion(s.driver), version(t, app.DB, s.driver))
			for _, name := range []string{"event_outbox", "sale_daily_reports", "sale_refund_daily_reports",
				"stock_daily_reports", "financial_accounts", "financial_account_entries", "cash_shifts",
				"categories", "dining_tables", "kitchen_tickets", "sales_channels", "supplier_payments"} {
				require.Contains(t, afterTables, name, "new table %s missing", name)
			}

			// The rebuilt sale reports add up to the seeded year: a sale
			// counts on the day it was completed, a refund takes it off on
			// the refund's own day (net = the COMPLETED sales).
			var want struct{ N, Revenue int64 }
			require.NoError(t, app.DB.Raw(`SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS revenue FROM sales WHERE status = 'COMPLETED'`).Scan(&want).Error)
			var got struct{ N, Revenue int64 }
			require.NoError(t, app.DB.Raw(`SELECT COALESCE(SUM(sales_count), 0) AS n, COALESCE(SUM(revenue), 0) AS revenue FROM sale_daily_reports`).Scan(&got).Error)
			require.Greater(t, want.N, int64(200), "the fixture holds about a year of sales")
			require.Equal(t, want, got, "sale report totals vs the sales history")
			var refunds struct{ Want, Got int64 }
			require.NoError(t, app.DB.Raw(`SELECT
				(SELECT COALESCE(SUM(total), 0) FROM sales WHERE status = 'REFUNDED') AS want,
				(SELECT COALESCE(SUM(refund_amount), 0) FROM sale_refund_daily_reports) AS got`).Scan(&refunds).Error)
			require.Positive(t, refunds.Want)
			require.Equal(t, refunds.Want, refunds.Got, "refund report vs the refunded sales")
			var days int64
			require.NoError(t, app.DB.Raw(`SELECT COUNT(DISTINCT day) FROM sale_daily_reports`).Scan(&days).Error)
			require.Greater(t, days, int64(150), "the history is spread over the year, not folded onto one day")

			// The business type: from the stored setting, written into config.yaml.
			require.Equal(t, tc.business, app.Business)
			cfgText, err := os.ReadFile(s.cfgPath)
			require.NoError(t, err)
			require.Contains(t, string(cfgText), "type: "+string(tc.business))

			// The pre-upgrade backup is there and listed with its versions.
			bs := s.backups(t, app.DB)
			require.Len(t, bs, 1)
			require.Equal(t, backupv1.BackupKind_BACKUP_KIND_PRE_UPGRADE, bs[0].GetKind())
			require.Equal(t, "v1.7.0", bs[0].GetUpgradeFrom())
			require.Equal(t, "v2.0.0", bs[0].GetUpgradeTo())
			require.EqualValues(t, fromSchema, bs[0].GetSchemaVersion())
			// Its manifest names the build that made it, not "dev".
			manifest, err := os.ReadFile(filepath.Join(s.cfg.Backup.Directory, bs[0].GetName(), "manifest.txt"))
			require.NoError(t, err)
			require.Contains(t, string(manifest), "app_version=v2.0.0\n")
			requireNoMarker(t, s)

			// Every user signs in with the password v1.7.0 gave them.
			for _, email := range fixtureUsers {
				u := login(t, base, email)
				require.Equal(t, email, u.GetEmail())
			}
			// The leftover apoteker of the retail shop keeps its stored role.
			if tc.typ == "retail" {
				var role string
				require.NoError(t, app.DB.Raw(`SELECT role FROM users WHERE email = ?`, "apoteker@v170.local").Scan(&role).Error)
				require.Equal(t, "APOTEKER", role)
			} else {
				require.Equal(t, authv1.Role_ROLE_APOTEKER, login(t, base, "apoteker@v170.local").GetRole())
			}
		})
	}
}

// acceptance: UPG-3
// A migration that fails half-way (a NO TRANSACTION one, so part of it stays
// behind) puts the pre-upgrade backup back: the data, the schema version and
// the table list are exactly the v1.7.0 ones, the boot stops with exit code 3,
// and the same release does not retry (nor take another backup) on the next
// start.
func TestUpgradeFailedMigrationRestoresTheBackup(t *testing.T) {
	s := newShop(t, "pharmacy")
	g := s.open(t)
	before := snapshot(t, g)
	beforeSettings := settings(t, g)
	beforeTables := tables(t, g, s.driver)

	fsys := withFailingMigration(s.driver)
	err := upgrade.Run(context.Background(), g, s.cfg, upgrade.Options{Migrations: fsys, AppVersion: "v2.0.0"})
	require.Error(t, err)
	require.Equal(t, upgrade.ExitNotApplied, upgrade.ExitCodeOf(err))
	var ue *upgrade.Error
	require.True(t, errors.As(err, &ue))
	require.NotEmpty(t, ue.Backup)

	require.EqualValues(t, fromSchema, version(t, g, s.driver), "schema back at v1.7.0")
	require.Equal(t, beforeTables, tables(t, g, s.driver), "no table of the failed upgrade left behind")
	require.Equal(t, before, snapshot(t, g))
	require.Equal(t, beforeSettings, settings(t, g))
	requireNoMarker(t, s)
	_, err = os.Stat(failurePath(s))
	require.NoError(t, err, "the failure is recorded")

	bs := s.backups(t, g)
	require.Len(t, bs, 1)
	require.Equal(t, ue.Backup, bs[0].GetName())

	// The same release starting again (a service manager restarting it)
	// stops at once: no new backup, nothing touched.
	err = upgrade.Run(context.Background(), g, s.cfg, upgrade.Options{Migrations: fsys, AppVersion: "v2.0.0"})
	require.Equal(t, upgrade.ExitNotApplied, upgrade.ExitCodeOf(err))
	require.Len(t, s.backups(t, g), 1)
	require.EqualValues(t, fromSchema, version(t, g, s.driver))

	// A fixed release upgrades the restored data fine.
	require.NoError(t, upgrade.Run(context.Background(), g, s.cfg, upgrade.Options{AppVersion: "v2.0.1"}))
	require.EqualValues(t, dbmigrate.LatestVersion(s.driver), version(t, g, s.driver))
	_, err = os.Stat(failurePath(s))
	require.ErrorIs(t, err, os.ErrNotExist, "success clears the failure record")
}

// acceptance: UPG-4
// An upgrade cut off mid-way (here: right after sqlite 00075 dropped `users`
// and before it renamed users_new into place; on Postgres after 00074) leaves
// the marker. The next start puts the pre-upgrade backup back and runs the
// upgrade again to the end, on the real app graph.
func TestUpgradeInterruptedIsRestoredAndFinished(t *testing.T) {
	s := newShop(t, "retail")
	g := s.open(t)
	before := snapshot(t, g)
	sqlDB, err := g.DB()
	require.NoError(t, err)

	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		_ = upgrade.RunWithMigrate(context.Background(), g, s.cfg, upgrade.Options{AppVersion: "v2.0.0"},
			func(context.Context) error {
				if err := dbmigrate.RunUpTo(sqlDB, s.driver, migrations.FS(s.driver), 74); err != nil {
					t.Errorf("migrate to 74: %v", err)
					runtime.Goexit()
				}
				if s.driver == "sqlite" {
					runUntilDropUsers(t, g)
				}
				runtime.Goexit() // the power cut: nothing after this runs
				return nil
			})
	}()
	wg.Wait()
	require.False(t, t.Failed())

	_, err = os.Stat(markerPath(s))
	require.NoError(t, err, "a cut-off upgrade leaves its marker")
	if s.driver == "sqlite" {
		names := tables(t, g, s.driver)
		require.NotContains(t, names, "users", "the cut came between DROP TABLE users and the RENAME")
		require.Contains(t, names, "users_new")
	}
	require.NoError(t, sqlDB.Close())

	// The next start.
	app, base := s.boot(t, "v2.0.0")
	require.EqualValues(t, dbmigrate.LatestVersion(s.driver), version(t, app.DB, s.driver))
	after := snapshot(t, app.DB)
	for k, v := range before {
		require.Equal(t, v, after[k], "table data %q", k)
	}
	requireNoMarker(t, s)
	require.Len(t, s.backups(t, app.DB), 1, "the resumed upgrade reuses its backup")
	for _, email := range fixtureUsers {
		login(t, base, email)
	}
}

// runUntilDropUsers runs sqlite 00075's statements up to and including
// `DROP TABLE users`, the moment a power cut would hurt most.
func runUntilDropUsers(t *testing.T, g *gorm.DB) {
	t.Helper()
	b, err := fs.ReadFile(migrations.FS("sqlite"), "00075_restaurant_roles_product_kind.sql")
	require.NoError(t, err)
	text := strings.ReplaceAll(string(b), "\r\n", "\n")
	up, _, _ := strings.Cut(text, "-- +goose Down")
	_, up, _ = strings.Cut(up, "-- +goose Up")
	var lines []string
	for _, l := range strings.Split(up, "\n") {
		if strings.HasPrefix(strings.TrimSpace(l), "--") {
			continue
		}
		lines = append(lines, l)
	}
	for _, stmt := range strings.Split(strings.Join(lines, "\n"), ";") {
		stmt = strings.TrimSpace(stmt)
		if stmt == "" {
			continue
		}
		require.NoError(t, g.Exec(stmt).Error, stmt)
		if stmt == "DROP TABLE users" {
			return
		}
	}
	t.Fatal("00075 has no DROP TABLE users")
}

// acceptance: UPG-5
// No backup = no upgrade: when the pre-upgrade backup cannot be made (here the
// backup folder is a file), the database is not touched and the boot stops
// with exit code 3. backup.pre_upgrade: false is the escape hatch: the
// upgrade then runs without a backup.
func TestUpgradeWithoutBackupDoesNotStart(t *testing.T) {
	s := newShop(t, "retail")
	g := s.open(t)
	before := snapshot(t, g)
	require.NoError(t, os.WriteFile(s.cfg.Backup.Directory, []byte("not a folder"), 0o600))

	err := upgrade.Run(context.Background(), g, s.cfg, upgrade.Options{AppVersion: "v2.0.0"})
	require.Equal(t, upgrade.ExitNotApplied, upgrade.ExitCodeOf(err))
	require.EqualValues(t, fromSchema, version(t, g, s.driver))
	require.Equal(t, before, snapshot(t, g))
	requireNoMarker(t, s)

	off := false
	s.cfg.Backup.PreUpgrade = &off
	require.NoError(t, upgrade.Run(context.Background(), g, s.cfg, upgrade.Options{AppVersion: "v2.0.0"}))
	require.EqualValues(t, dbmigrate.LatestVersion(s.driver), version(t, g, s.driver))
}

// acceptance: UPG-6
// A fresh install takes no backup: there is nothing to keep.
func TestUpgradeFreshInstallTakesNoBackup(t *testing.T) {
	s := newShop(t, "pharmacy")
	if s.driver != "sqlite" {
		t.Skip("covered on SQLite: a fresh Postgres database would need its own throwaway database")
	}
	require.NoError(t, os.Remove(s.cfg.Database.Path))
	g := s.open(t)
	require.EqualValues(t, 0, version(t, g, s.driver))
	require.NoError(t, upgrade.Run(context.Background(), g, s.cfg, upgrade.Options{AppVersion: "v2.0.0"}))
	require.EqualValues(t, dbmigrate.LatestVersion(s.driver), version(t, g, s.driver))
	require.Empty(t, s.backups(t, g))
	requireNoMarker(t, s)
}

// The exit codes main stops with.
func TestExitCodeOf(t *testing.T) {
	require.Equal(t, 1, upgrade.ExitCodeOf(errors.New("other")))
	require.Equal(t, 3, upgrade.ExitCodeOf(&upgrade.Error{Code: upgrade.ExitNotApplied, Err: errors.New("x")}))
	require.Equal(t, 4, upgrade.ExitCodeOf(&upgrade.Error{Code: upgrade.ExitRestoreFailed, Err: errors.New("x")}))
}
