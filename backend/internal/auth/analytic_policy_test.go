package auth_test

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	// Registers the analytic service descriptors BuildPolicy walks.
	_ "github.com/justmart/backend/gen/finance_iface/v1"
	_ "github.com/justmart/backend/gen/inventory_iface/v1"
	_ "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/auth"
)

// Analytics (CLAUDE.md "Analytics revamp"): the Owner and the Admin (PHARMACIST) read every metric, as they read the
// old analytics pages and the Keuangan reads; the till roles see none. Pinned where the interceptor reads it.
func TestAnalyticPolicy_OwnerAndAdminReadTillNothing(t *testing.T) {
	t.Parallel()
	policy := auth.BuildPolicy()
	for _, svc := range []string{
		"/pos_iface.v1.SaleAnalyticService/",
		"/inventory_iface.v1.StockAnalyticService/",
		"/finance_iface.v1.FinanceAnalyticService/",
	} {
		for _, rpc := range []string{"MetricSearch", "MetricData"} {
			p, ok := policy[svc+rpc]
			require.True(t, ok, "missing %s%s", svc, rpc)
			require.False(t, p.Public, svc+rpc)
			require.ElementsMatch(t, []string{"OWNER", "PHARMACIST"}, roles(p), svc+rpc)
		}
		// Every procedure of the service is one of the two: a new RPC must be placed deliberately.
		n := 0
		for proc := range policy {
			if strings.HasPrefix(proc, svc) {
				n++
			}
		}
		require.Equal(t, 2, n, svc)
	}
}
