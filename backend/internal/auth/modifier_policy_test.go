package auth_test

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	// Registers the inventory descriptors BuildPolicy walks.
	_ "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/auth"
)

// Menu options (card R6): every till role reads a dish's options, marks one
// sold out mid-service and sees the note chips; only managers write the
// groups, options and ingredients. Pelayan / Dapur get nothing yet. Fails
// when a new ModifierService RPC is not placed in this table.
// acceptance: RESTO-56
func TestModifierPolicy_TillReadsManagersWrite(t *testing.T) {
	t.Parallel()
	till := []string{"OWNER", "PHARMACIST", "CASHIER", "APOTEKER"}
	// The Pelayan reads a dish's options to order at a table (card R7).
	floor := append(append([]string{}, till...), "WAITER")
	managers := []string{"OWNER", "PHARMACIST"}
	want := map[string][]string{
		"GetOptions":             floor,
		"SetOptionSoldOut":       till,
		"ListNoteChips":          floor,
		"CreateOptionGroup":      managers,
		"UpdateOptionGroup":      managers,
		"DeleteOptionGroup":      managers,
		"MoveOptionGroup":        managers,
		"CreateOption":           managers,
		"UpdateOption":           managers,
		"DeleteOption":           managers,
		"AddOptionIngredient":    managers,
		"UpdateOptionIngredient": managers,
		"RemoveOptionIngredient": managers,
		"CopyOptions":            managers,
	}
	policy := auth.BuildPolicy()
	const svc = "/inventory_iface.v1.ModifierService/"
	seen := 0
	for proc, p := range policy {
		if !strings.HasPrefix(proc, svc) {
			continue
		}
		seen++
		name := strings.TrimPrefix(proc, svc)
		wantRoles, ok := want[name]
		require.True(t, ok, "ModifierService/%s is not in this policy table", name)
		require.False(t, p.Public, name)
		require.ElementsMatch(t, wantRoles, roles(p), name)
	}
	require.Equal(t, len(want), seen)
	require.ElementsMatch(t, floor, roles(policy["/pos_iface.v1.SaleService/SetItemOptions"]))
}
