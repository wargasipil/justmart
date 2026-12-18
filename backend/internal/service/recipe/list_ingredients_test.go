package recipe_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// ingredientsShop: Kerupuk minus, Bawang at its minimum, Beras fine, Garam
// unused, Kecap archived.
func ingredientsShop(t *testing.T, e env) map[string]string {
	t.Helper()
	ids := map[string]string{
		"kerupuk": e.ingredient(t, "BB-1", "Kerupuk", "pcs", "", 0),
		"bawang":  e.ingredient(t, "BB-2", "Bawang merah", "g", "kg", 1000),
		"beras":   e.ingredient(t, "BB-3", "Beras", "g", "kg", 1000),
		"garam":   e.ingredient(t, "BB-4", "Garam", "g", "kg", 1000),
		"kecap":   e.ingredient(t, "BB-5", "Kecap manis", "ml", "l", 1000),
	}
	dish := e.item(t, "MN-1", "Nasi Goreng", 32000, "")
	for _, k := range []string{"kerupuk", "bawang", "beras", "kecap"} {
		e.add(t, dish, ids[k], 10)
	}
	e.lot(t, ids["bawang"], 600, 48000, 1000, 1)
	e.lot(t, ids["beras"], 42000, 14000, 1000, 1)
	lot := e.lot(t, ids["kerupuk"], 10, 300, 1, 1)
	require.NoError(t, e.db.Create(&model.StockMovement{BatchID: lot, Qty: -14, Type: "SALE", UserID: e.ownerID, WarehouseID: e.mainWH}).Error)
	require.NoError(t, e.db.Model(&model.Product{}).Where("id IN ?", []string{ids["bawang"]}).Update("min_stock", 2000).Error)
	require.NoError(t, e.db.Model(&model.Product{}).Where("id IN ?", []string{ids["beras"]}).Update("min_stock", 25000).Error)
	require.NoError(t, e.db.Model(&model.Product{}).Where("id = ?", ids["kecap"]).Update("active", false).Error)
	return ids
}

// acceptance: RESTO-19
func TestListIngredients_NeedsActionFirstAndFilters(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	ingredientsShop(t, e)
	list := func(f inventoryifacev1.IngredientFilter, q string) []*inventoryifacev1.IngredientRow {
		r, err := e.svc.ListIngredients(e.ctx, connect.NewRequest(&inventoryifacev1.ListIngredientsRequest{Filter: f, Query: q}))
		require.NoError(t, err)
		require.Equal(t, int32(len(r.Msg.Ingredients)), r.Msg.Total)
		return r.Msg.Ingredients
	}
	names := func(rows []*inventoryifacev1.IngredientRow) []string {
		out := []string{}
		for _, r := range rows {
			out = append(out, r.Name)
		}
		return out
	}
	all := list(inventoryifacev1.IngredientFilter_INGREDIENT_FILTER_ALL, "")
	require.Equal(t, []string{"Kerupuk", "Bawang merah", "Beras", "Garam"}, names(all))
	require.Equal(t, inventoryifacev1.IngredientStatus_INGREDIENT_STATUS_MINUS, all[0].Status)
	require.Equal(t, int64(-4), all[0].Stock)
	require.Equal(t, inventoryifacev1.IngredientStatus_INGREDIENT_STATUS_LOW, all[1].Status)
	require.Equal(t, int64(48000), all[1].CostNum)
	require.Equal(t, int64(1000), all[1].CostDen)
	require.Equal(t, "kg", all[1].PackUnit)
	require.Equal(t, int32(1), all[1].UsedIn)
	require.Equal(t, inventoryifacev1.IngredientStatus_INGREDIENT_STATUS_OK, all[2].Status)
	require.Equal(t, int32(0), all[3].UsedIn)

	require.Equal(t, []string{"Kerupuk", "Bawang merah"}, names(list(inventoryifacev1.IngredientFilter_INGREDIENT_FILTER_TO_BUY, "")))
	require.Equal(t, []string{"Kerupuk"}, names(list(inventoryifacev1.IngredientFilter_INGREDIENT_FILTER_MINUS, "")))
	require.Equal(t, []string{"Garam"}, names(list(inventoryifacev1.IngredientFilter_INGREDIENT_FILTER_UNUSED, "")))
	require.Equal(t, []string{"Kecap manis"}, names(list(inventoryifacev1.IngredientFilter_INGREDIENT_FILTER_ARCHIVED, "")))
	require.Equal(t, []string{"Beras"}, names(list(inventoryifacev1.IngredientFilter_INGREDIENT_FILTER_ALL, "bera")))
	require.Equal(t, []string{"Beras"}, names(list(inventoryifacev1.IngredientFilter_INGREDIENT_FILTER_ALL, "bb-3")))

	page, err := e.svc.ListIngredients(e.ctx, connect.NewRequest(&inventoryifacev1.ListIngredientsRequest{Limit: 2, Offset: 2}))
	require.NoError(t, err)
	require.Equal(t, int32(4), page.Msg.Total)
	require.Equal(t, []string{"Beras", "Garam"}, names(page.Msg.Ingredients))
}
