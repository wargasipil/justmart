package auth_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	_ "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/auth"
)

// acceptance: RET-23
// Supplier returns and supplier credit (card RT1) are Pemilik + Admin only,
// reads and writes alike: no till role, no restaurant role.
func TestSupplierReturnPolicy_OwnerAndAdminOnly(t *testing.T) {
	t.Parallel()
	policy := auth.BuildPolicy()
	procs := []string{
		"CreatePurchaseReturn", "ListPurchaseReturns", "GetPurchaseReturn", "GetPurchaseReturnsSummary",
		"CreateSupplierReturn", "SendSupplierReturn", "CancelSupplierReturn", "SettleSupplierReturn",
		"GetSupplierCredit", "ListSupplierCreditEntries", "CashOutSupplierCredit",
	}
	check := func(proc string) {
		p, ok := policy[proc]
		require.True(t, ok, "missing procedure %s", proc)
		require.False(t, p.Public, proc)
		var roles []string
		for r := range p.AllowedRoles {
			roles = append(roles, r)
		}
		require.ElementsMatch(t, []string{"OWNER", "PHARMACIST"}, roles, proc)
	}
	for _, m := range procs {
		check("/purchasing_iface.v1.PurchaseReturnService/" + m)
	}
	// Paying with supplier credit goes through PayPurchase: same two roles.
	check("/purchasing_iface.v1.PurchasePaymentService/PayPurchase")
}
