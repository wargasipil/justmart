package recipe_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
)

// acceptance: RESTO-19
func TestSetMinStock_TurnsTheStatus(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	milk := e.ingredient(t, "BB-1", "Susu UHT", "ml", "l", 1000)
	e.lot(t, milk, 3500, 18500, 1000, 1)
	r, err := e.svc.SetMinStock(e.ctx, connect.NewRequest(&inventoryifacev1.SetMinStockRequest{ProductId: milk, MinStock: 6000}))
	require.NoError(t, err)
	require.Equal(t, int64(6000), r.Msg.Ingredient.MinStock)
	require.Equal(t, inventoryifacev1.IngredientStatus_INGREDIENT_STATUS_LOW, r.Msg.Ingredient.Status)

	_, err = e.svc.SetMinStock(e.ctx, connect.NewRequest(&inventoryifacev1.SetMinStockRequest{ProductId: milk, MinStock: -1}))
	requireToken(t, err, connect.CodeInvalidArgument, "recipe.min_stock_invalid")
	dish := e.item(t, "MN-1", "Kopi susu", 22000, "")
	_, err = e.svc.SetMinStock(e.ctx, connect.NewRequest(&inventoryifacev1.SetMinStockRequest{ProductId: dish, MinStock: 1}))
	requireToken(t, err, connect.CodeFailedPrecondition, "recipe.product_not_ingredient")
}
