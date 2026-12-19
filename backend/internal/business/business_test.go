package business_test

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/justmart/backend/internal/business"
	"github.com/justmart/backend/internal/config"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/servicetest"
)

// A config written by an operator: comments, blank lines and CRLF endings.
const oldConfig = "# Justmart config\r\nserver:\r\n  host: 127.0.0.1 # this PC only\r\n  port: 8080\r\n\r\n# the database\r\ndatabase:\r\n  driver: sqlite\r\n"

func writeConfig(t *testing.T, text string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), "config.yaml")
	require.NoError(t, os.WriteFile(p, []byte(text), 0o644))
	return p
}

// An install from before business.type: the type its database stored (the old
// Pengaturan switch) is written into config.yaml once, keeping every comment,
// blank line and CRLF, and becomes the type the shop runs. Loading the file
// again gives the same type, and the old row is no longer what decides.
// acceptance: PACK-1
func TestResolve_MissingKeyCopiesTheStoredTypeIntoTheConfigFile(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	db, _ := servicetest.New(t)
	require.NoError(t, common.StoreLegacyBusinessType(ctx, db, common.BussinessTypePharmacyShop))
	path := writeConfig(t, oldConfig)
	cfg, err := config.Load(path)
	require.NoError(t, err)
	require.Empty(t, cfg.Business.Type)

	bt, err := business.Resolve(ctx, db, cfg)
	require.NoError(t, err)
	require.Equal(t, business.Pharmacy, bt)
	got, err := common.GetBussinessType(ctx, db)
	require.NoError(t, err)
	require.Equal(t, common.BussinessTypePharmacyShop, got)

	raw, err := os.ReadFile(path)
	require.NoError(t, err)
	text := string(raw)
	require.Contains(t, text, oldConfig, "everything the operator wrote is kept, byte for byte")
	require.Contains(t, text, "business:\r\n  type: pharmacy\r\n")
	require.NotContains(t, text[len(oldConfig):], "\n\n", "no LF-only lines in a CRLF file")

	again, err := config.Load(path)
	require.NoError(t, err)
	require.Equal(t, "pharmacy", again.Business.Type)

	// From now on the file decides: a stored row saying otherwise is ignored.
	require.NoError(t, common.StoreLegacyBusinessType(ctx, db, common.BussinessTypeRetail))
	bt, err = business.Resolve(ctx, db, again)
	require.NoError(t, err)
	require.Equal(t, business.Pharmacy, bt)
}

// A brand-new install (nothing stored) is a retail shop, and says so in its
// config file.
// acceptance: PACK-1
func TestResolve_FreshInstallIsRetailAndWritten(t *testing.T) {
	t.Parallel()
	db, _ := servicetest.New(t)
	path := writeConfig(t, "server:\n  port: 8080\n")
	cfg, err := config.Load(path)
	require.NoError(t, err)

	bt, err := business.Resolve(context.Background(), db, cfg)
	require.NoError(t, err)
	require.Equal(t, business.Retail, bt)
	raw, err := os.ReadFile(path)
	require.NoError(t, err)
	require.Contains(t, string(raw), "server:\n  port: 8080\n")
	require.Contains(t, string(raw), "business:\n  type: retail\n")
}

// When the file cannot be written (a read-only image, no rights), the stored
// type is still used: the shop keeps running as it did, with a warning.
// acceptance: PACK-2
func TestResolve_UnwritableConfigStillUsesTheStoredType(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	db, _ := servicetest.New(t)
	require.NoError(t, common.StoreLegacyBusinessType(ctx, db, common.BussinessTypePharmacyShop))
	// A path whose folder does not exist cannot be replaced.
	cfg := &config.Config{SourcePath: filepath.Join(t.TempDir(), "gone", "config.yaml")}

	bt, err := business.Resolve(ctx, db, cfg)
	require.NoError(t, err)
	require.Equal(t, business.Pharmacy, bt)
	got, err := common.GetBussinessType(ctx, db)
	require.NoError(t, err)
	require.Equal(t, common.BussinessTypePharmacyShop, got)
}

// A read-only file on disk is refused the same way.
// acceptance: PACK-2
func TestResolve_ReadOnlyConfigFile(t *testing.T) {
	if runtime.GOOS != "windows" && os.Geteuid() == 0 {
		t.Skip("root writes read-only files")
	}
	t.Parallel()
	ctx := context.Background()
	db, _ := servicetest.New(t)
	require.NoError(t, common.StoreLegacyBusinessType(ctx, db, common.BussinessTypePharmacyShop))
	dir := t.TempDir()
	path := filepath.Join(dir, "config.yaml")
	require.NoError(t, os.WriteFile(path, []byte("server:\n  port: 8080\n"), 0o444))
	// The atomic rename needs write rights on the folder too.
	require.NoError(t, os.Chmod(dir, 0o555))
	t.Cleanup(func() { _ = os.Chmod(dir, 0o755); _ = os.Chmod(path, 0o644) })
	cfg, err := config.Load(path)
	require.NoError(t, err)

	bt, err := business.Resolve(ctx, db, cfg)
	require.NoError(t, err)
	require.Equal(t, business.Pharmacy, bt)
}

// business.type set in the file (or the environment) is used as is; nothing
// is written and the stored row is not read.
func TestResolve_ConfiguredTypeWins(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	db, _ := servicetest.New(t)
	require.NoError(t, common.StoreLegacyBusinessType(ctx, db, common.BussinessTypePharmacyShop))
	path := writeConfig(t, "business:\n  type: retail\n")
	cfg, err := config.Load(path)
	require.NoError(t, err)

	bt, err := business.Resolve(ctx, db, cfg)
	require.NoError(t, err)
	require.Equal(t, business.Retail, bt)
	raw, err := os.ReadFile(path)
	require.NoError(t, err)
	require.Equal(t, "business:\n  type: retail\n", string(raw))
}

// restaurant is accepted by the parser and starts the restaurant pack (R1:
// the refusal P0 put there is gone); an unknown word is refused by the parser.
// acceptance: PACK-3
func TestResolve_RestaurantStartsTheRestaurantPack(t *testing.T) {
	t.Parallel()
	db, _ := servicetest.New(t)
	ctx := context.Background()
	cfg, err := config.Load(writeConfig(t, "business:\n  type: Restaurant\n"))
	require.NoError(t, err)
	require.Equal(t, "restaurant", cfg.Business.Type)

	bt, err := business.Resolve(ctx, db, cfg)
	require.NoError(t, err)
	require.Equal(t, business.Restaurant, bt)
	stored, err := common.GetBussinessType(ctx, db)
	require.NoError(t, err)
	require.Equal(t, common.BussinessTypeRestaurant, stored)

	_, err = config.Load(writeConfig(t, "business:\n  type: bakery\n"))
	require.ErrorContains(t, err, "not one of pharmacy, retail, restaurant")
}

// The text edit handles a `business:` block that has other keys or nothing
// under it, and leaves a set type alone.
func TestWriteConfigType_Shapes(t *testing.T) {
	t.Parallel()
	cases := map[string]struct{ in, want string }{
		"empty block": {"business:\nserver:\n  port: 1\n", "business:\n  type: retail\nserver:\n  port: 1\n"},
		"other child": {"business:\n    note: x # kept\n", "business:\n    type: retail\n    note: x # kept\n"},
		"already set": {"business:\n  type: pharmacy\n", "business:\n  type: pharmacy\n"},
	}
	for name, c := range cases {
		path := writeConfig(t, c.in)
		require.NoError(t, business.WriteConfigType(path, "retail"), name)
		raw, err := os.ReadFile(path)
		require.NoError(t, err)
		require.Equal(t, c.want, string(raw), name)
	}
	flow := writeConfig(t, "business: {type: retail}\n")
	require.Error(t, business.WriteConfigType(flow, "pharmacy"))
}

// The pack gate: the prescription APIs belong to the pharmacy pack (the whole
// PrescriptionService and the two Rx methods of SaleService); everything
// unlisted is core and open to every pack.
// acceptance: PACK-4
func TestAllowed_PerPack(t *testing.T) {
	t.Parallel()
	rx := []string{
		"/prescription_iface.v1.PrescriptionService/ListPrescriptions",
		"/prescription_iface.v1.PrescriptionService/GetPrescription",
		"/prescription_iface.v1.PrescriptionService/CreatePrescription",
		"/prescription_iface.v1.PrescriptionService/UpdatePrescription",
		"/prescription_iface.v1.PrescriptionService/VoidPrescription",
		"/pos_iface.v1.SaleService/AttachPrescription",
		"/pos_iface.v1.SaleService/DetachPrescription",
	}
	core := []string{
		"/pos_iface.v1.SaleService/CompleteSale",
		"/inventory_iface.v1.ProductService/ListProducts",
		"/settings_iface.v1.SettingsService/GetBranding",
		"/some_new_iface.v1.NewService/AnyMethod",
	}
	for _, p := range rx {
		require.True(t, business.Allowed(business.Pharmacy, p), p)
		require.False(t, business.Allowed(business.Retail, p), p)
		require.False(t, business.Allowed(business.Restaurant, p), p)
	}
	for _, p := range core {
		for _, bt := range []business.Type{business.Pharmacy, business.Retail, business.Restaurant} {
			require.True(t, business.Allowed(bt, p), "%s in %s", p, bt)
		}
	}
}

// Card R3: open orders and the Servis & pembayaran settings are the
// restaurant's own (split payment rides on core CompleteSale, which refuses
// tenders outside a restaurant).
// acceptance: RESTO-40
func TestAllowed_RestaurantCheckout(t *testing.T) {
	t.Parallel()
	resto := []string{
		"/pos_iface.v1.SaleService/SendSale",
		"/pos_iface.v1.SaleService/ListOpenOrders",
		"/settings_iface.v1.SettingsService/GetCheckoutSettings",
		"/settings_iface.v1.SettingsService/SetCheckoutSettings",
	}
	for _, p := range resto {
		require.True(t, business.Allowed(business.Restaurant, p), p)
		require.False(t, business.Allowed(business.Retail, p), p)
		require.False(t, business.Allowed(business.Pharmacy, p), p)
	}
}

// Card R6: menu options are the restaurant's (ModifierService and changing a
// line's options); AddItem's option_ids are refused elsewhere by the sale.
// acceptance: RESTO-57
func TestAllowed_RestaurantOptions(t *testing.T) {
	t.Parallel()
	for _, p := range []string{
		"/inventory_iface.v1.ModifierService/GetOptions",
		"/inventory_iface.v1.ModifierService/CreateOptionGroup",
		"/inventory_iface.v1.ModifierService/SetOptionSoldOut",
		"/pos_iface.v1.SaleService/SetItemOptions",
	} {
		require.True(t, business.Allowed(business.Restaurant, p), p)
		require.False(t, business.Allowed(business.Retail, p), p)
		require.False(t, business.Allowed(business.Pharmacy, p), p)
	}
	require.True(t, business.Allowed(business.Retail, "/pos_iface.v1.SaleService/AddItem"))
}

// Card R8: the kitchen (stations, tickets, the kitchen screen, the void log)
// is the restaurant's.
// acceptance: RESTO-96
func TestAllowed_RestaurantKitchen(t *testing.T) {
	t.Parallel()
	for _, p := range []string{
		"/pos_iface.v1.KitchenService/ListTickets",
		"/pos_iface.v1.KitchenService/CreateStation",
		"/pos_iface.v1.KitchenService/ListVoidLog",
	} {
		require.True(t, business.Allowed(business.Restaurant, p), p)
		require.False(t, business.Allowed(business.Retail, p), p)
		require.False(t, business.Allowed(business.Pharmacy, p), p)
	}
}

// Card R10: the restaurant dashboard and Analitik tabs are the restaurant's;
// Pesanan's order-type filter rides on core's ListSales.
// acceptance: RESTO-123
func TestAllowed_RestaurantReports(t *testing.T) {
	t.Parallel()
	for _, p := range []string{
		"/pos_iface.v1.RestoReportService/GetRestoDashboard",
		"/pos_iface.v1.RestoReportService/GetRestoReport",
	} {
		require.True(t, business.Allowed(business.Restaurant, p), p)
		require.False(t, business.Allowed(business.Retail, p), p)
		require.False(t, business.Allowed(business.Pharmacy, p), p)
	}
	require.True(t, business.Allowed(business.Retail, "/pos_iface.v1.SaleService/ListSales"))
}

// The role a pack does not have: a leftover Apoteker is a Kasir outside a
// pharmacy, and himself in a pharmacy.
// acceptance: PACK-5
func TestRoleAliases(t *testing.T) {
	t.Parallel()
	require.Nil(t, business.RoleAliases(business.Pharmacy))
	require.Equal(t, map[string]string{"APOTEKER": "CASHIER"}, business.RoleAliases(business.Retail))
	require.Equal(t, map[string]string{"APOTEKER": "CASHIER"}, business.RoleAliases(business.Restaurant))
	// A leftover Pelayan / Dapur is never turned into a Kasir (they never take
	// money): no pack aliases them.
	for _, bt := range []business.Type{business.Pharmacy, business.Retail, business.Restaurant} {
		require.NotContains(t, business.RoleAliases(bt), "WAITER")
		require.NotContains(t, business.RoleAliases(bt), "KITCHEN")
	}
	require.Equal(t, "business.not_in_pack", business.GateToken)
}
