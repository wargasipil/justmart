package auth_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	_ "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/auth"
)

// The financial statements follow Keuangan's split: Owner and Admin read the
// statements, the tax months and the settings; only the Owner changes the
// settings (and, in FinanceService, buys/disposes of assets and pays tax); the
// till roles see nothing.
// acceptance: RPT-16
func TestStatementPolicy_OwnerAdminReadOwnerWritesTillNothing(t *testing.T) {
	t.Parallel()
	policy := auth.BuildPolicy()
	svc := "/finance_iface.v1.FinancialStatementService/"
	reads := []string{"GetFinancialStatements", "ListTaxPeriods", "GetStatementSettings"}
	writes := []string{"SetStatementSettings"}
	for _, name := range reads {
		p, ok := policy[svc+name]
		require.True(t, ok, "missing %s", name)
		require.ElementsMatch(t, []string{"OWNER", "PHARMACIST"}, roles(p), name)
	}
	for _, name := range writes {
		p, ok := policy[svc+name]
		require.True(t, ok, "missing %s", name)
		require.ElementsMatch(t, []string{"OWNER"}, roles(p), name)
	}
	n := 0
	for proc := range policy {
		if len(proc) > len(svc) && proc[:len(svc)] == svc {
			n++
		}
	}
	require.Equal(t, len(reads)+len(writes), n)

	fin := "/finance_iface.v1.FinanceService/"
	for _, name := range []string{"CreateFixedAsset", "UpdateFixedAsset", "DisposeFixedAsset", "PayTax"} {
		require.ElementsMatch(t, []string{"OWNER"}, roles(policy[fin+name]), name)
	}
	for _, name := range []string{"ListFixedAssets", "GetFixedAsset"} {
		require.ElementsMatch(t, []string{"OWNER", "PHARMACIST"}, roles(policy[fin+name]), name)
	}
}
