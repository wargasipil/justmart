package recipe_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// acceptance: RESTO-64
func TestGetPortions_FewestAnyIngredientMakes(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dish := e.item(t, "MN-1", "Nasi Goreng", 32000, "")
	coffee := e.item(t, "MN-2", "Es Kopi", 22000, "")
	plain := e.item(t, "MN-3", "Croissant", 22000, "") // no recipe: not listed
	gone := e.item(t, "MN-4", "Mie", 28000, "")
	rice := e.ingredient(t, "BB-1", "Nasi", "g", "kg", 1000)
	egg := e.ingredient(t, "BB-2", "Telur", "butir", "", 0)
	beans := e.ingredient(t, "BB-3", "Kopi", "g", "kg", 1000)
	noodle := e.ingredient(t, "BB-4", "Mie", "g", "", 0)
	e.lot(t, rice, 1000, 15000, 1000, 1) // 1000 g: 5 portions of 200 g
	e.lot(t, egg, 3, 2000, 1, 1)         // 3 eggs: 3 portions
	e.lot(t, beans, 50, 120000, 1000, 1) // 50 g: 2 portions of 18 g
	e.add(t, dish, rice, 200)
	e.add(t, dish, egg, 1)
	e.add(t, coffee, beans, 18)
	e.add(t, gone, noodle, 100) // never bought: 0
	_ = plain

	r, err := e.svc.GetPortions(e.ctx, connect.NewRequest(&inventoryifacev1.GetPortionsRequest{}))
	require.NoError(t, err)
	got := map[string]int64{}
	for _, it := range r.Msg.Items {
		got[it.ProductId] = it.Portions
	}
	require.Equal(t, map[string]int64{dish: 3, coffee: 2, gone: 0}, got)

	// An archived item is not listed; a minus ingredient makes 0.
	require.NoError(t, e.db.Model(&model.Product{}).Where("id = ?", coffee).Update("active", false).Error)
	require.NoError(t, e.db.Create(&model.StockMovement{BatchID: e.lot(t, egg, 1, 2000, 1, 0), Qty: -10, Type: "ADJUSTMENT", Reason: "test", UserID: e.ownerID, WarehouseID: e.mainWH}).Error)
	r, err = e.svc.GetPortions(e.ctx, connect.NewRequest(&inventoryifacev1.GetPortionsRequest{}))
	require.NoError(t, err)
	got = map[string]int64{}
	for _, it := range r.Msg.Items {
		got[it.ProductId] = it.Portions
	}
	require.Equal(t, map[string]int64{dish: 0, gone: 0}, got)
}
