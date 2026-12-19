package auth_test

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	// Registers the pos descriptors BuildPolicy walks.
	_ "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/business"
)

// Saluran penjualan (card R9): every till role reads the channels (the
// Kasir's picker) and a menu item's channel prices; only managers set them
// up. Pelayan and Dapur get nothing (an ojol order is taken at the counter).
// Restaurant only. Fails when a new ChannelService RPC is not placed here.
// acceptance: RESTO-107
func TestChannelPolicy_TillReadsManagersWrite(t *testing.T) {
	t.Parallel()
	till := []string{"OWNER", "PHARMACIST", "CASHIER", "APOTEKER"}
	managers := []string{"OWNER", "PHARMACIST"}
	want := map[string][]string{
		"ListChannels":            till,
		"GetProductChannelPrices": till,
		"CreateChannel":           managers,
		"UpdateChannel":           managers,
		"DeleteChannel":           managers,
		"SetProductChannelPrices": managers,
	}
	policy := auth.BuildPolicy()
	const svc = "/pos_iface.v1.ChannelService/"
	seen := 0
	for proc, p := range policy {
		if !strings.HasPrefix(proc, svc) {
			continue
		}
		seen++
		name := strings.TrimPrefix(proc, svc)
		wantRoles, ok := want[name]
		require.True(t, ok, "ChannelService/%s is not in this policy table", name)
		require.False(t, p.Public, name)
		require.ElementsMatch(t, wantRoles, roles(p), name)
		require.True(t, business.Allowed(business.Restaurant, proc), name)
		require.False(t, business.Allowed(business.Retail, proc), name)
		require.False(t, business.Allowed(business.Pharmacy, proc), name)
	}
	require.Equal(t, len(want), seen)
}
