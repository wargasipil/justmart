package recipe_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
)

// acceptance: RESTO-19
func TestGetIngredientCounts_MatchTheList(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	ingredientsShop(t, e)
	r, err := e.svc.GetIngredientCounts(e.ctx, connect.NewRequest(&inventoryifacev1.GetIngredientCountsRequest{}))
	require.NoError(t, err)
	c := r.Msg.Counts
	require.Equal(t, int32(4), c.All)
	require.Equal(t, int32(2), c.ToBuy)
	require.Equal(t, int32(1), c.Minus)
	require.Equal(t, int32(1), c.Unused)
	require.Equal(t, int32(1), c.Archived)
	// Parity: each count is what the list returns for that chip.
	for f, want := range map[inventoryifacev1.IngredientFilter]int32{
		inventoryifacev1.IngredientFilter_INGREDIENT_FILTER_ALL:      c.All,
		inventoryifacev1.IngredientFilter_INGREDIENT_FILTER_TO_BUY:   c.ToBuy,
		inventoryifacev1.IngredientFilter_INGREDIENT_FILTER_MINUS:    c.Minus,
		inventoryifacev1.IngredientFilter_INGREDIENT_FILTER_UNUSED:   c.Unused,
		inventoryifacev1.IngredientFilter_INGREDIENT_FILTER_ARCHIVED: c.Archived,
	} {
		l, err := e.svc.ListIngredients(e.ctx, connect.NewRequest(&inventoryifacev1.ListIngredientsRequest{Filter: f}))
		require.NoError(t, err)
		require.Equal(t, want, l.Msg.Total, f.String())
	}
	q, err := e.svc.GetIngredientCounts(e.ctx, connect.NewRequest(&inventoryifacev1.GetIngredientCountsRequest{Query: "kerupuk"}))
	require.NoError(t, err)
	require.Equal(t, int32(1), q.Msg.Counts.All)
	require.Equal(t, int32(0), q.Msg.Counts.Unused)
}
