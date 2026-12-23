package recipe_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/errs"
)

// Typed errors (docs/errors.md, card E5): a recipe refusal names the menu item
// and the ingredient it is about.
// acceptance: ERR-43
func TestTypedErrors_RecipeRefusalsCarryData(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	nasi := e.item(t, "NG1", "Nasi goreng", 20_000, "")
	teh := e.item(t, "TH1", "Es teh", 5_000, "")
	telur := e.ingredient(t, "TL1", "Telur", "butir", "", 1)

	// An ingredient taken twice: its name.
	e.add(t, nasi, telur, 1)
	_, err := e.svc.AddRecipeLine(e.ctx, connect.NewRequest(&inventoryifacev1.AddRecipeLineRequest{ProductId: nasi, ComponentId: telur, QtyBase: 2}))
	require.Equal(t, connect.CodeAlreadyExists, connect.CodeOf(err))
	d, ok := errs.Detail[*inventoryifacev1.RecipeServiceErr](err)
	require.True(t, ok)
	require.Equal(t, telur, d.GetComponentTaken().GetComponentId())
	require.Equal(t, "Telur", d.GetComponentTaken().GetComponentName())

	// A menu item as its own ingredient.
	_, err = e.svc.AddRecipeLine(e.ctx, connect.NewRequest(&inventoryifacev1.AddRecipeLineRequest{ProductId: teh, ComponentId: teh, QtyBase: 1}))
	require.Equal(t, "recipe.self", errs.Token(err))
	d, _ = errs.Detail[*inventoryifacev1.RecipeServiceErr](err)
	require.Equal(t, "Es teh", d.GetSelf().GetProductName())

	// An ingredient with a recipe of its own (one level deep).
	_, err = e.svc.AddRecipeLine(e.ctx, connect.NewRequest(&inventoryifacev1.AddRecipeLineRequest{ProductId: teh, ComponentId: nasi, QtyBase: 1}))
	require.Equal(t, "recipe.component_has_recipe", errs.Token(err))
	d, _ = errs.Detail[*inventoryifacev1.RecipeServiceErr](err)
	require.Equal(t, "Nasi goreng", d.GetComponentHasRecipe().GetComponentName())

	// The quantity's limits.
	_, err = e.svc.AddRecipeLine(e.ctx, connect.NewRequest(&inventoryifacev1.AddRecipeLineRequest{ProductId: teh, ComponentId: telur, QtyBase: 0}))
	f := errs.CommonOf(err).GetInvalidField()
	require.Equal(t, "recipe.qty_invalid", errs.Token(err))
	require.Equal(t, "qty", f.GetField())
	require.EqualValues(t, 1, f.GetMin())

	// Copying onto a recipe that is not empty names it.
	e.add(t, teh, telur, 1)
	_, err = e.svc.CopyRecipe(e.ctx, connect.NewRequest(&inventoryifacev1.CopyRecipeRequest{FromProductId: nasi, ToProductId: teh}))
	d, _ = errs.Detail[*inventoryifacev1.RecipeServiceErr](err)
	require.Equal(t, "recipe.target_not_empty", errs.Token(err))
	require.Equal(t, "Es teh", d.GetTargetNotEmpty().GetProductName())

	// An ingredient is not a menu item.
	_, err = e.svc.AddRecipeLine(e.ctx, connect.NewRequest(&inventoryifacev1.AddRecipeLineRequest{ProductId: telur, ComponentId: teh, QtyBase: 1}))
	d, _ = errs.Detail[*inventoryifacev1.RecipeServiceErr](err)
	require.Equal(t, "recipe.product_not_item", errs.Token(err))
	require.Equal(t, "Telur", d.GetNotItem().GetProductName())

	// Bad selling hours carry what was typed.
	_, err = e.svc.SetSellWindow(e.ctx, connect.NewRequest(&inventoryifacev1.SetSellWindowRequest{ProductId: teh, SellFrom: "10:00", SellUntil: "10:00"}))
	d, _ = errs.Detail[*inventoryifacev1.RecipeServiceErr](err)
	require.Equal(t, "recipe.sell_time_invalid", errs.Token(err))
	require.Equal(t, "10:00", d.GetSellTimeInvalid().GetSellFrom())
}
