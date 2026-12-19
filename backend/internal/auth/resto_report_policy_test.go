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

// The restaurant dashboard and Analitik (card R10) are the managers', like
// the shop's other analytics: a Kasir keeps core's own-performance
// dashboard, and Pelayan / Dapur never see money. Restaurant only. Fails when
// a new RestoReportService RPC is not placed here.
// acceptance: RESTO-124
func TestRestoReportPolicy_ManagersOnly(t *testing.T) {
	t.Parallel()
	policy := auth.BuildPolicy()
	const svc = "/pos_iface.v1.RestoReportService/"
	want := map[string]bool{"GetRestoDashboard": true, "GetRestoReport": true}
	seen := 0
	for proc, p := range policy {
		if !strings.HasPrefix(proc, svc) {
			continue
		}
		seen++
		name := strings.TrimPrefix(proc, svc)
		require.True(t, want[name], "RestoReportService/%s is not in this policy table", name)
		require.False(t, p.Public, name)
		require.ElementsMatch(t, []string{"OWNER", "PHARMACIST"}, roles(p), name)
		require.True(t, business.Allowed(business.Restaurant, proc), name)
		require.False(t, business.Allowed(business.Retail, proc), name)
	}
	require.Equal(t, len(want), seen)
}
