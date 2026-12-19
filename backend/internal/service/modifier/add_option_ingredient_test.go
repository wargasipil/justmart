package modifier_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
	modsvc "github.com/justmart/backend/internal/service/modifier"
)

// acceptance: RESTO-50
func TestAddOptionIngredient_CostsTheOption(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dish := e.dish(t, "MN-1", "Nasi Goreng", 32000)
	egg := e.ingredient(t, "BB-1", "Telur ayam", "butir")
	oil := e.ingredient(t, "BB-2", "Minyak goreng", "ml")
	e.lot(t, egg, 30, 2100)
	g, _ := e.group(t, dish, "Tambahan", false, 3)
	telur, _ := e.option(t, g, "Telur ceplok", 4000, false)

	add := func(component string, qty int64) (*inventoryifacev1.MenuOptions, error) {
		r, err := e.svc.AddOptionIngredient(e.ctx, connect.NewRequest(&inventoryifacev1.AddOptionIngredientRequest{OptionId: telur, ComponentId: component, QtyBase: qty}))
		if err != nil {
			return nil, err
		}
		return r.Msg.Options, nil
	}
	o, err := add(egg, 1)
	require.NoError(t, err)
	op := o.Groups[0].Options[0]
	require.Len(t, op.Ingredients, 1)
	require.Equal(t, "Telur ayam", op.Ingredients[0].ComponentName)
	require.Equal(t, "butir", op.Ingredients[0].Unit)
	require.Equal(t, int64(2100), op.Cost)
	require.False(t, op.CostMissing)

	o, err = add(oil, 10) // never bought: its cost is unknown
	require.NoError(t, err)
	require.True(t, o.Groups[0].Options[0].CostMissing)
	require.Equal(t, int64(2100), o.Groups[0].Options[0].Cost)
}

// acceptance: RESTO-50
func TestAddOptionIngredient_Refusals(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dish := e.dish(t, "MN-1", "Nasi Goreng", 32000)
	egg := e.ingredient(t, "BB-1", "Telur ayam", "butir")
	gone := e.ingredient(t, "BB-2", "Sosis lama", "pcs")
	require.NoError(t, e.db.Model(&model.Product{}).Where("id = ?", gone).Update("active", false).Error)
	combo := e.dish(t, "MN-2", "Paket hemat", 40000)
	require.NoError(t, e.db.Create(&model.ProductRecipeItem{ProductID: combo, ComponentProductID: egg, QtyBase: 1}).Error)
	g, _ := e.group(t, dish, "Tambahan", false, 3)
	telur, _ := e.option(t, g, "Telur ceplok", 4000, false)
	add := func(component string, qty int64) error {
		_, err := e.svc.AddOptionIngredient(e.ctx, connect.NewRequest(&inventoryifacev1.AddOptionIngredientRequest{OptionId: telur, ComponentId: component, QtyBase: qty}))
		return err
	}
	require.NoError(t, add(egg, 1))
	requireToken(t, add(egg, 2), connect.CodeAlreadyExists, modsvc.TokenComponentTaken)
	requireToken(t, add(egg, 0), connect.CodeInvalidArgument, modsvc.TokenQtyInvalid)
	requireToken(t, add(dish, 1), connect.CodeInvalidArgument, modsvc.TokenSelf)
	requireToken(t, add(gone, 1), connect.CodeFailedPrecondition, modsvc.TokenComponentArchived)
	requireToken(t, add(combo, 1), connect.CodeFailedPrecondition, modsvc.TokenComponentHasRecipe)
	requireToken(t, add("00000000-0000-0000-0000-000000000000", 1), connect.CodeNotFound, modsvc.TokenComponentNotFound)
}
