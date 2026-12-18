package auth_test

import (
	"sort"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/justmart/backend/internal/auth"
	// Registers every service descriptor BuildPolicy walks (the server's
	// whole graph), so this test sees every RPC of the app.
	_ "github.com/justmart/backend/internal/server"
)

// The restaurant roles (R1) reach exactly what they are given, nothing by
// default: every RPC lists its roles, so a new role starts with no access.
// Pelayan (WAITER) never takes money, Dapur (KITCHEN) only works the kitchen
// screen; in R1 both may only pick their session warehouse (and their own
// account, which is open to every signed-in role). Later cards (tables R7, the
// kitchen screen R8) widen this list on purpose: update it with them.
// acceptance: RESTO-3
func TestRestaurantRolesPolicy_OnlyWhatTheyAreGiven(t *testing.T) {
	t.Parallel()
	policy := auth.BuildPolicy()

	granted := func(role string) []string {
		var out []string
		for proc, p := range policy {
			if _, ok := p.AllowedRoles[role]; ok {
				out = append(out, proc)
			}
		}
		sort.Strings(out)
		return out
	}
	want := []string{
		"/warehouse_iface.v1.WarehouseService/ListUserWarehouses",
		"/warehouse_iface.v1.WarehouseService/SetDefaultWarehouse",
	}
	require.Equal(t, want, granted("WAITER"))
	require.Equal(t, want, granted("KITCHEN"))

	// Never the till, payments, refunds or Keuangan (explicit, so the intent
	// survives a widened grant list).
	for _, proc := range []string{
		"/pos_iface.v1.SaleService/CompleteSale",
		"/pos_iface.v1.SaleService/ReceiveSalePayment",
		"/pos_iface.v1.SaleService/RefundSale",
		"/purchasing_iface.v1.PurchasePaymentService/PayPurchase",
	} {
		if p, ok := policy[proc]; ok {
			require.NotContains(t, p.AllowedRoles, "WAITER", proc)
			require.NotContains(t, p.AllowedRoles, "KITCHEN", proc)
		}
	}
	for proc, p := range policy {
		if strings.HasPrefix(proc, "/finance_iface.v1.") {
			require.NotContains(t, p.AllowedRoles, "WAITER", proc)
			require.NotContains(t, p.AllowedRoles, "KITCHEN", proc)
		}
	}
	require.Contains(t, policy, "/pos_iface.v1.SaleService/CompleteSale")
}
