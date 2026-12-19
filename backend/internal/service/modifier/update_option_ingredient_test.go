package modifier_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	modsvc "github.com/justmart/backend/internal/service/modifier"
)

// ingredientLine gives a fresh option one ingredient and returns the line id.
func ingredientLine(t *testing.T, e env) (string, string) {
	t.Helper()
	dish := e.dish(t, "MN-1", "Nasi Goreng", 32000)
	egg := e.ingredient(t, "BB-1", "Telur ayam", "butir")
	g, _ := e.group(t, dish, "Tambahan", false, 3)
	telur, _ := e.option(t, g, "Telur ceplok", 4000, false)
	r, err := e.svc.AddOptionIngredient(e.ctx, connect.NewRequest(&inventoryifacev1.AddOptionIngredientRequest{OptionId: telur, ComponentId: egg, QtyBase: 1}))
	require.NoError(t, err)
	return r.Msg.Options.Groups[0].Options[0].Ingredients[0].Id, dish
}

// acceptance: RESTO-50
func TestUpdateOptionIngredient_ChangesTheAmount(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	line, _ := ingredientLine(t, e)
	r, err := e.svc.UpdateOptionIngredient(e.ctx, connect.NewRequest(&inventoryifacev1.UpdateOptionIngredientRequest{Id: line, QtyBase: 2}))
	require.NoError(t, err)
	require.Equal(t, int64(2), r.Msg.Options.Groups[0].Options[0].Ingredients[0].QtyBase)

	_, err = e.svc.UpdateOptionIngredient(e.ctx, connect.NewRequest(&inventoryifacev1.UpdateOptionIngredientRequest{Id: line, QtyBase: modsvc.MaxQtyBase + 1}))
	requireToken(t, err, connect.CodeInvalidArgument, modsvc.TokenQtyInvalid)
	_, err = e.svc.UpdateOptionIngredient(e.ctx, connect.NewRequest(&inventoryifacev1.UpdateOptionIngredientRequest{Id: "00000000-0000-0000-0000-000000000000", QtyBase: 1}))
	requireToken(t, err, connect.CodeNotFound, modsvc.TokenIngredientNotFound)
}
