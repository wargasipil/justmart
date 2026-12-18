package recipe_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// acceptance: RESTO-23
func TestListRecipeUses_TheItemsUsingAComponent(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	onion := e.ingredient(t, "BB-1", "Bawang merah", "g", "kg", 1000)
	a := e.item(t, "MN-1", "Nasi Goreng", 32000, "")
	b := e.item(t, "MN-2", "Ayam Geprek", 28000, "")
	e.add(t, a, onion, 15)
	e.add(t, b, onion, 8)
	require.NoError(t, e.db.Model(&model.Product{}).Where("id = ?", b).Update("active", false).Error)

	r, err := e.svc.ListRecipeUses(e.ctx, connect.NewRequest(&inventoryifacev1.ListRecipeUsesRequest{ComponentId: onion}))
	require.NoError(t, err)
	require.Equal(t, int32(2), r.Msg.Total)
	require.Equal(t, "Ayam Geprek", r.Msg.Uses[0].Name)
	require.False(t, r.Msg.Uses[0].Active)
	require.Equal(t, int64(15), r.Msg.Uses[1].QtyBase)

	page, err := e.svc.ListRecipeUses(e.ctx, connect.NewRequest(&inventoryifacev1.ListRecipeUsesRequest{ComponentId: onion, Limit: 1, Offset: 1}))
	require.NoError(t, err)
	require.Len(t, page.Msg.Uses, 1)
	require.Equal(t, "Nasi Goreng", page.Msg.Uses[0].Name)

	_, err = e.svc.ListRecipeUses(e.ctx, connect.NewRequest(&inventoryifacev1.ListRecipeUsesRequest{ComponentId: "00000000-0000-0000-0000-00000000dead"}))
	requireToken(t, err, connect.CodeNotFound, "recipe.product_not_found")
}
