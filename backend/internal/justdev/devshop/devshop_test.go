package devshop

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/justmart/backend/internal/config"
	"github.com/justmart/backend/internal/db"
	"github.com/justmart/backend/internal/justdev"
)

func TestSmallCatalog_KeepsEveryKind(t *testing.T) {
	for _, shop := range []shopSpec{retailShop, pharmacyShop} {
		small := smallCatalog(shop.Products)
		var multi, grosir, noexp bool
		for _, p := range small {
			multi = multi || len(p.Units) > 0
			grosir = grosir || len(p.Tiers) > 0
			noexp = noexp || p.NoExpiry
		}
		if !multi || !grosir || !noexp || len(small) >= len(shop.Products) {
			t.Errorf("%s: small catalog %d/%d multi=%v grosir=%v noexpiry=%v", shop.Title, len(small), len(shop.Products), multi, grosir, noexp)
		}
	}
	rx := false
	for _, p := range smallCatalog(pharmacyShop.Products) {
		rx = rx || p.Rx
	}
	if !rx {
		t.Error("the small pharmacy has no prescription item")
	}
}

func TestCalendarDays(t *testing.T) {
	a := time.Date(2026, 12, 16, 0, 30, 0, 0, time.Local)
	if got := calendarDays(a, time.Date(2026, 10, 14, 23, 0, 0, 0, time.Local)); got != -63 {
		t.Fatalf("got %d", got)
	}
}

func repoRoot() string {
	_, file, _, _ := runtime.Caller(0)
	return filepath.Clean(filepath.Join(filepath.Dir(file), "..", "..", "..", ".."))
}

// One real seed of a small pharmacy on SQLite in a temp dev home: two months
// of history, orders in every status, nothing left on the event bus, the
// reports rebuilt; a second seed is refused; Wipe empties it.
// acceptance: JUSTDEV-10
func TestSeed_SmallPharmacyOnSQLite(t *testing.T) {
	if testing.Short() {
		t.Skip("seeds a whole shop")
	}
	e, err := justdev.OpenDevEnv(repoRoot(), filepath.Join(t.TempDir(), "dev"))
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("JUSTMART_DB_DRIVER", "postgres") // must be scrubbed, not obeyed
	ctx := context.Background()
	sum, err := Seed(ctx, Options{Env: e, Type: "pharmacy", Size: SizeSmall})
	if err != nil {
		t.Fatal(err)
	}
	if sum.Sales < 100 || sum.CreditSales == 0 || sum.Refunds == 0 || sum.Accounts != 4 {
		t.Errorf("summary %+v", sum)
	}
	for _, st := range []string{"DRAFT", "SENT", "PARTIALLY_RECEIVED", "RECEIVED", "CLOSED", "VOIDED"} {
		if sum.PurchaseOrders[st] == 0 {
			t.Errorf("no %s order: %v", st, sum.PurchaseOrders)
		}
	}
	roles := map[string]bool{}
	for _, u := range sum.Users {
		roles[u.Role] = true
	}
	if len(sum.Users) != 5 || !roles["Apoteker (APOTEKER)"] {
		t.Errorf("users %+v", sum.Users)
	}
	cfgText, _ := os.ReadFile(e.ConfigPath())
	if want := "business:\n  type: pharmacy"; !strings.Contains(string(cfgText), want) {
		t.Errorf("dev config lacks %q", want)
	}

	cfg, err := config.Load(e.ConfigPath())
	if err != nil {
		t.Fatal(err)
	}
	gdb, err := db.Open(cfg)
	if err != nil {
		t.Fatal(err)
	}
	closeDB := func() {
		if s, _ := gdb.DB(); s != nil {
			_ = s.Close()
		}
	}
	t.Cleanup(closeDB)
	q := func(sql string, dst any) {
		t.Helper()
		if err := gdb.Raw(sql).Scan(dst).Error; err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
	}
	var pending, builds, refunds int64
	q("SELECT count(*) FROM event_outbox WHERE done_at IS NULL", &pending)
	q("SELECT count(*) FROM analytic_report_builds", &builds)
	q("SELECT count(*) FROM sales WHERE refunded_at IS NOT NULL", &refunds)
	if pending != 0 || builds == 0 || refunds == 0 {
		t.Errorf("pending events %d, report builds %d, refunds %d", pending, builds, refunds)
	}
	var first, last time.Time
	// ORDER BY + LIMIT, not min()/max(): an aggregate loses SQLite's column
	// type, so the driver would hand back a string.
	if err := gdb.Raw("SELECT completed_at FROM sales WHERE completed_at IS NOT NULL ORDER BY completed_at LIMIT 1").Row().Scan(&first); err != nil {
		t.Fatal(err)
	}
	if err := gdb.Raw("SELECT completed_at FROM sales WHERE completed_at IS NOT NULL ORDER BY completed_at DESC LIMIT 1").Row().Scan(&last); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	if last.After(now) || now.Sub(first) < 50*24*time.Hour || now.Sub(first) > 62*24*time.Hour {
		t.Errorf("sales span %s .. %s", first, last)
	}
	closeDB()

	if _, err := Seed(ctx, Options{Env: e, Type: "pharmacy"}); err == nil {
		t.Error("a second seed over a seeded shop was accepted")
	}
	if err := Wipe(ctx, e); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(e.SQLitePath()); !os.IsNotExist(err) {
		t.Errorf("the dev database survived the wipe: %v", err)
	}
}
