package auth_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	// Registers the pos descriptors BuildPolicy walks.
	_ "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/auth"
)

// Credit sales (F6b): a customer pays at the counter, so every till role may
// receive a credit-sale payment; the receivables summary (statements, the
// customer page's Piutang totals) is manager-tier.
// acceptance: CREDIT-12
func TestCreditSalePolicy_TillReceivesManagersSeeReceivables(t *testing.T) {
	t.Parallel()
	policy := auth.BuildPolicy()
	svc := "/pos_iface.v1.SaleService/"

	p, ok := policy[svc+"ReceiveSalePayment"]
	require.True(t, ok)
	require.False(t, p.Public)
	require.ElementsMatch(t, []string{"OWNER", "PHARMACIST", "CASHIER", "APOTEKER"}, roles(p))

	p, ok = policy[svc+"GetReceivablesSummary"]
	require.True(t, ok)
	require.False(t, p.Public)
	require.ElementsMatch(t, []string{"OWNER", "PHARMACIST"}, roles(p))
}
