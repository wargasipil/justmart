package recipe_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// acceptance: RESTO-12
func TestAddRecipeLine_OneLevelDeepAndRules(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dish := e.item(t, "MN-1", "Nasi Goreng", 32000, "")
	paket := e.item(t, "MN-2", "Paket", 36000, "")
	rice := e.ingredient(t, "BB-1", "Nasi putih", "g", "kg", 1000)
	egg := e.ingredient(t, "BB-2", "Telur", "butir", "", 0)

	r := e.add(t, dish, rice, 200)
	r = e.add(t, dish, egg, 1)
	require.Len(t, r.Lines, 2)
	require.Equal(t, "Nasi putih", r.Lines[0].ComponentName)
	require.Equal(t, int64(200), r.Lines[0].QtyBase)
	require.Equal(t, "g", r.Lines[0].Unit)
	require.Equal(t, "kg", r.Lines[0].PackUnit)
	require.Equal(t, int64(1000), r.Lines[0].PackFactor)

	add := func(item, comp string, qty int64) error {
		_, err := e.svc.AddRecipeLine(e.ctx, connect.NewRequest(&inventoryifacev1.AddRecipeLineRequest{ProductId: item, ComponentId: comp, QtyBase: qty}))
		return err
	}
	requireToken(t, add(dish, rice, 50), connect.CodeAlreadyExists, "recipe.component_taken")
	requireToken(t, add(dish, dish, 1), connect.CodeInvalidArgument, "recipe.self")
	requireToken(t, add(dish, egg, 0), connect.CodeInvalidArgument, "recipe.qty_invalid")
	// A component with its own recipe would make two levels.
	requireToken(t, add(paket, dish, 1), connect.CodeFailedPrecondition, "recipe.component_has_recipe")
	// An ingredient is never an item with a recipe.
	requireToken(t, add(rice, egg, 1), connect.CodeFailedPrecondition, "recipe.product_not_item")
	// An archived component is refused.
	require.NoError(t, e.db.Model(&model.Product{}).Where("id = ?", egg).Update("active", false).Error)
	requireToken(t, add(paket, egg, 1), connect.CodeFailedPrecondition, "recipe.component_archived")

	// A stocked item with no recipe may be a component (a bundle), and then
	// it cannot get a recipe of its own.
	water := e.item(t, "MN-3", "Air mineral", 5000, "")
	e.add(t, paket, water, 1)
	requireToken(t, add(water, rice, 10), connect.CodeFailedPrecondition, "recipe.used_as_component")
}
