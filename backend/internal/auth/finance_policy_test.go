package auth_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	// Registers the finance + purchasing descriptors BuildPolicy walks.
	_ "github.com/justmart/backend/gen/finance_iface/v1"
	_ "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/auth"
)

// Keuangan (decided 2026-12-08): the Owner does everything; Admin (PHARMACIST)
// reads accounts and statements and picks the paying account on a supplier
// payment; the till roles see nothing. This pins it where the interceptor
// reads it.
// acceptance: FIN-21
func TestFinancePolicy_OwnerMovesMoneyAdminReadsTillNothing(t *testing.T) {
	t.Parallel()
	policy := auth.BuildPolicy()
	svc := "/finance_iface.v1.FinanceService/"
	reads := []string{"ListAccounts", "GetAccountsSummary", "GetAccount", "SearchAccounts", "ResolveAccounts",
		"ListAccountEntries", "ListAccountActors", "GetFinanceReport", "ListWarehouseAccounts",
		"ListFinanceCategories", "ListReconciliations", "GetBooks", "ListBookClosings",
		"ListFixedAssets", "GetFixedAsset"}
	writes := []string{"CreateAccount", "UpdateAccount", "ArchiveAccount", "RestoreAccount", "TransferFunds",
		"RecordCapital", "ReconcileAccount", "SetWarehouseAccounts",
		"RecordIncome", "RecordExpense", "ReverseEntry", "CreateFinanceCategory", "UpdateFinanceCategory",
		"ArchiveFinanceCategory", "RestoreFinanceCategory", "CloseBooks", "ReopenBooks",
		"CreateFixedAsset", "UpdateFixedAsset", "DisposeFixedAsset", "PayTax", "SetOpeningBalance"}

	for _, name := range reads {
		p, ok := policy[svc+name]
		require.True(t, ok, "missing %s", name)
		require.False(t, p.Public, name)
		require.ElementsMatch(t, []string{"OWNER", "PHARMACIST"}, roles(p), name)
	}
	for _, name := range writes {
		p, ok := policy[svc+name]
		require.True(t, ok, "missing %s", name)
		require.False(t, p.Public, name)
		require.ElementsMatch(t, []string{"OWNER"}, roles(p), name)
	}
	// Every FinanceService procedure is in one of the two lists: a new RPC
	// must be placed deliberately, not inherit "authenticated only".
	n := 0
	for proc := range policy {
		if len(proc) > len(svc) && proc[:len(svc)] == svc {
			n++
		}
	}
	require.Equal(t, len(reads)+len(writes), n)

	p := policy["/purchasing_iface.v1.PurchasePaymentService/ListSupplierPayments"]
	require.ElementsMatch(t, []string{"OWNER", "PHARMACIST"}, roles(p))
}

func roles(p auth.Policy) []string {
	out := make([]string, 0, len(p.AllowedRoles))
	for r := range p.AllowedRoles {
		out = append(out, r)
	}
	return out
}
