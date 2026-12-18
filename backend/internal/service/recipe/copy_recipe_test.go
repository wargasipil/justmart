package recipe_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
)

// acceptance: RESTO-24
func TestCopyRecipe_OntoAnEmptyItem(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dish := e.item(t, "MN-1", "Nasi Goreng", 32000, "")
	copyID := e.item(t, "MN-1B", "Nasi Goreng Pedas", 33000, "")
	rice := e.ingredient(t, "BB-1", "Nasi putih", "g", "kg", 1000)
	egg := e.ingredient(t, "BB-2", "Telur", "butir", "", 0)
	e.add(t, dish, rice, 200)
	e.add(t, dish, egg, 1)

	r, err := e.svc.CopyRecipe(e.ctx, connect.NewRequest(&inventoryifacev1.CopyRecipeRequest{FromProductId: dish, ToProductId: copyID}))
	require.NoError(t, err)
	require.Len(t, r.Msg.Recipe.Lines, 2)
	require.Equal(t, int64(200), r.Msg.Recipe.Lines[0].QtyBase)

	_, err = e.svc.CopyRecipe(e.ctx, connect.NewRequest(&inventoryifacev1.CopyRecipeRequest{FromProductId: dish, ToProductId: copyID}))
	requireToken(t, err, connect.CodeFailedPrecondition, "recipe.target_not_empty")
	empty := e.item(t, "MN-9", "Kosong", 1000, "")
	other := e.item(t, "MN-10", "Lain", 1000, "")
	_, err = e.svc.CopyRecipe(e.ctx, connect.NewRequest(&inventoryifacev1.CopyRecipeRequest{FromProductId: empty, ToProductId: other}))
	requireToken(t, err, connect.CodeFailedPrecondition, "recipe.source_empty")
}
