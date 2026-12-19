package auth_test

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	// Registers the pos descriptors BuildPolicy walks.
	_ "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/auth"
)

// Buka / Tutup kasir (card R4): the till roles open, move and close shifts
// and read their reports; managers keep the drawers and the history; only the
// owner switches "Wajib buka kasir". Pelayan / Dapur get nothing. Fails when
// a new ShiftService RPC is not placed in this table.
// acceptance: SHIFT-14
func TestShiftPolicy_TillUsesShiftsManagersKeepDrawers(t *testing.T) {
	t.Parallel()
	till := []string{"OWNER", "PHARMACIST", "CASHIER", "APOTEKER"}
	managers := []string{"OWNER", "PHARMACIST"}
	want := map[string][]string{
		"ListDrawers":      till,
		"CreateDrawer":     managers,
		"UpdateDrawer":     managers,
		"GetCurrentShift":  till,
		"OpenShift":        till,
		"RecordCashMove":   till,
		"CloseShift":       till,
		"GetShift":         till,
		"ListShifts":       managers,
		"GetShiftSettings": till,
		"SetShiftSettings": {"OWNER"},
	}
	policy := auth.BuildPolicy()
	const svc = "/pos_iface.v1.ShiftService/"
	seen := 0
	for proc, p := range policy {
		if !strings.HasPrefix(proc, svc) {
			continue
		}
		seen++
		name := strings.TrimPrefix(proc, svc)
		wantRoles, ok := want[name]
		require.True(t, ok, "ShiftService/%s is not in this policy table", name)
		require.False(t, p.Public, name)
		require.ElementsMatch(t, wantRoles, roles(p), name)
	}
	require.Equal(t, len(want), seen)
}
