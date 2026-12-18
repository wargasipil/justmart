package recipe_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// acceptance: RESTO-23
func TestGetIngredient_RowAndUseIn30Days(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	onion := e.ingredient(t, "BB-1", "Bawang merah", "g", "kg", 1000)
	lot := e.lot(t, onion, 2000, 48000, 1000, 1)
	require.NoError(t, e.db.Create(&model.StockMovement{BatchID: lot, Qty: -300, Type: "SALE", UserID: e.ownerID, WarehouseID: e.mainWH}).Error)
	require.NoError(t, e.db.Create(&model.StockMovement{BatchID: lot, Qty: 30, Type: "RETURN", UserID: e.ownerID, WarehouseID: e.mainWH}).Error)

	r, err := e.svc.GetIngredient(e.ctx, connect.NewRequest(&inventoryifacev1.GetIngredientRequest{ProductId: onion}))
	require.NoError(t, err)
	require.Equal(t, int64(1730), r.Msg.Ingredient.Stock)
	require.Equal(t, int64(270), r.Msg.Ingredient.Used_30D)
	require.Equal(t, "Bawang merah", r.Msg.Ingredient.Name)

	dish := e.item(t, "MN-1", "Nasi Goreng", 32000, "")
	_, err = e.svc.GetIngredient(e.ctx, connect.NewRequest(&inventoryifacev1.GetIngredientRequest{ProductId: dish}))
	requireToken(t, err, connect.CodeFailedPrecondition, "recipe.product_not_ingredient")
}
