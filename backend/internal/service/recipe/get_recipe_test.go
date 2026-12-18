package recipe_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
)

// acceptance: RESTO-13
func TestGetRecipe_CostsFromLatestPurchasePrice(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	group := e.category(t, "Makanan", nil, 3500)
	sub := e.category(t, "Nasi", &group, 0) // no target of its own: the group's
	dish := e.item(t, "MN-1", "Nasi Goreng Kampung", 32000, sub)
	rice := e.ingredient(t, "BB-1", "Nasi putih", "g", "kg", 1000)
	egg := e.ingredient(t, "BB-2", "Telur ayam", "butir", "", 0)
	onion := e.ingredient(t, "BB-3", "Bawang merah", "g", "kg", 1000)

	// Rice bought twice: the LATEST price counts (14.000/kg), not the older
	// 12.000 nor an average.
	e.lot(t, rice, 5000, 12000, 1000, 10)
	e.lot(t, rice, 5000, 14000, 1000, 2)
	e.lot(t, egg, 30, 2100, 1, 3)
	// Onion never bought with a cost.
	e.add(t, dish, rice, 200)
	e.add(t, dish, egg, 1)
	e.add(t, dish, onion, 15)

	r, err := e.svc.GetRecipe(e.ctx, connect.NewRequest(&inventoryifacev1.GetRecipeRequest{ProductId: dish}))
	require.NoError(t, err)
	c := r.Msg.Recipe
	require.Len(t, c.Lines, 3)
	require.Equal(t, int64(14000), c.Lines[0].CostNum)
	require.Equal(t, int64(1000), c.Lines[0].CostDen)
	require.Equal(t, int64(2800), c.Lines[0].LineCost) // 200 g x Rp 14
	require.Equal(t, int64(10000), c.Lines[0].Stock)
	require.Equal(t, int64(2100), c.Lines[1].LineCost)
	require.Equal(t, int64(0), c.Lines[2].LineCost)
	require.True(t, c.CostMissing)
	require.Equal(t, int64(4900), c.Hpp)
	require.Equal(t, int64(32000), c.Price)
	require.Equal(t, int32(1531), c.FoodCostBp) // 4900 / 32000 = 15.31 %
	require.Equal(t, int32(3500), c.TargetBp)
	require.Equal(t, group, c.TargetCategoryId)

	// A sub-category's own target wins over its group's.
	require.NoError(t, e.db.Exec("UPDATE categories SET food_cost_target_bp = 3000 WHERE id = ?", sub).Error)
	r, err = e.svc.GetRecipe(e.ctx, connect.NewRequest(&inventoryifacev1.GetRecipeRequest{ProductId: dish}))
	require.NoError(t, err)
	require.Equal(t, int32(3000), r.Msg.Recipe.TargetBp)

	_, err = e.svc.GetRecipe(e.ctx, connect.NewRequest(&inventoryifacev1.GetRecipeRequest{ProductId: "00000000-0000-0000-0000-00000000dead"}))
	requireToken(t, err, connect.CodeNotFound, "recipe.product_not_found")
}
