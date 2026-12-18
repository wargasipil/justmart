package recipe_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
)

// acceptance: RESTO-12
func TestUpdateAndRemoveRecipeLine(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dish := e.item(t, "MN-1", "Nasi Goreng", 32000, "")
	rice := e.ingredient(t, "BB-1", "Nasi putih", "g", "kg", 1000)
	e.lot(t, rice, 1000, 14000, 1000, 1)
	r := e.add(t, dish, rice, 200)
	id := r.Lines[0].Id

	up, err := e.svc.UpdateRecipeLine(e.ctx, connect.NewRequest(&inventoryifacev1.UpdateRecipeLineRequest{Id: id, QtyBase: 250}))
	require.NoError(t, err)
	require.Equal(t, int64(250), up.Msg.Recipe.Lines[0].QtyBase)
	require.Equal(t, int64(3500), up.Msg.Recipe.Hpp)

	_, err = e.svc.UpdateRecipeLine(e.ctx, connect.NewRequest(&inventoryifacev1.UpdateRecipeLineRequest{Id: id, QtyBase: -1}))
	requireToken(t, err, connect.CodeInvalidArgument, "recipe.qty_invalid")

	rm, err := e.svc.RemoveRecipeLine(e.ctx, connect.NewRequest(&inventoryifacev1.RemoveRecipeLineRequest{Id: id}))
	require.NoError(t, err)
	require.Empty(t, rm.Msg.Recipe.Lines)
	require.Equal(t, int64(0), rm.Msg.Recipe.Hpp)

	_, err = e.svc.RemoveRecipeLine(e.ctx, connect.NewRequest(&inventoryifacev1.RemoveRecipeLineRequest{Id: id}))
	requireToken(t, err, connect.CodeNotFound, "recipe.line_not_found")
}
