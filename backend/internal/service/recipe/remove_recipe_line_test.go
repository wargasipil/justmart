package recipe_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
)

// acceptance: RESTO-12
func TestRemoveRecipeLine_LastLineLeavesAPlainItem(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dish := e.item(t, "MN-1", "Es teh", 8000, "")
	tea := e.ingredient(t, "BB-1", "Teh", "g", "kg", 1000)
	r := e.add(t, dish, tea, 5)
	_, err := e.svc.RemoveRecipeLine(e.ctx, connect.NewRequest(&inventoryifacev1.RemoveRecipeLineRequest{Id: r.Lines[0].Id}))
	require.NoError(t, err)
	info, err := e.svc.GetMenuItem(e.ctx, connect.NewRequest(&inventoryifacev1.GetMenuItemRequest{ProductId: dish}))
	require.NoError(t, err)
	require.Equal(t, int32(0), info.Msg.Item.RecipeLines)
}
