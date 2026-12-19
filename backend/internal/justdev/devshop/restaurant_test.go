package devshop

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/justmart/backend/internal/config"
	"github.com/justmart/backend/internal/db"
	"github.com/justmart/backend/internal/justdev"
)

// `justdev seed --type restaurant` builds Kedai Senja on SQLite in a temp dev
// home: an empty first-run restaurant (5 categories, 30 menu items, 40 bahan
// baku in stock, the restaurant roles, no sale), with business.type:
// restaurant in the dev config.
// acceptance: RESTO-9
func TestSeed_RestaurantOnSQLite(t *testing.T) {
	if testing.Short() {
		t.Skip("seeds a whole shop")
	}
	e, err := justdev.OpenDevEnv(repoRoot(), filepath.Join(t.TempDir(), "dev"))
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	sum, err := Seed(ctx, Options{Env: e, Type: "restaurant"})
	if err != nil {
		t.Fatal(err)
	}
	roles := map[string]int{}
	for _, u := range sum.Users {
		roles[u.Role]++
	}
	if sum.Products != 70 || sum.Sales != 0 || roles["Pelayan (WAITER)"] != 2 || roles["Dapur (KITCHEN)"] != 1 {
		t.Errorf("summary %+v", sum)
	}
	cfgText, _ := os.ReadFile(e.ConfigPath())
	if want := "business:\n  type: restaurant"; !strings.Contains(string(cfgText), want) {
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
	t.Cleanup(func() {
		if s, _ := gdb.DB(); s != nil {
			_ = s.Close()
		}
	})
	count := func(sql string) int64 {
		t.Helper()
		var n int64
		if err := gdb.Raw(sql).Scan(&n).Error; err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
		return n
	}
	checks := map[string]int64{
		"SELECT count(*) FROM products WHERE product_kind = 'ITEM'":       30,
		"SELECT count(*) FROM products WHERE product_kind = 'INGREDIENT'": 40,
		"SELECT count(*) FROM categories":                                 5,
		"SELECT count(*) FROM sales":                                      0,
		// Every dish has a recipe (card R2); three ingredients start below their minimum.
		"SELECT count(DISTINCT product_id) FROM product_recipe_items":    30,
		"SELECT count(*) FROM categories WHERE food_cost_target_bp > 0":  5,
		"SELECT count(*) FROM products WHERE product_kind = 'INGREDIENT' AND min_stock > 0": 40,
		"SELECT count(*) FROM users WHERE role IN ('WAITER','KITCHEN')":   3,
		// Every ingredient arrived (one lot each); no dish has stock.
		"SELECT count(DISTINCT b.product_id) FROM batches b JOIN products p ON p.id = b.product_id WHERE p.product_kind = 'INGREDIENT'": 40,
		"SELECT count(*) FROM batches b JOIN products p ON p.id = b.product_id WHERE p.product_kind = 'ITEM'":                           0,
		"SELECT count(*) FROM event_outbox WHERE done_at IS NULL":                                                                       0,
		// Saluran penjualan (card R9): three ojol channels, each with its wallet.
		"SELECT count(*) FROM sales_channels c JOIN financial_accounts a ON a.id = c.account_id WHERE c.enabled": 3,
	}
	for sql, want := range checks {
		if got := count(sql); got != want {
			t.Errorf("%s = %d, want %d", sql, got, want)
		}
	}
	var title string
	if err := gdb.Raw("SELECT value FROM app_settings WHERE key = 'app_title'").Scan(&title).Error; err == nil && title != "" && title != "Kedai Senja" {
		t.Errorf("app title %q", title)
	}
}
