package recipe

import (
	"context"

	"connectrpc.com/connect"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/service/common"
)

// GetIngredientCounts: one count per chip of the Bahan baku page, for the
// same search as ListIngredients (same derived table and predicates).
func (s *RecipeService) GetIngredientCounts(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.GetIngredientCountsRequest],
) (*connect.Response[inventoryifacev1.GetIngredientCountsResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	db := s.db.WithContext(ctx)
	wh, err := common.ResolveWarehouse(ctx, db, caller)
	if err != nil {
		return nil, err
	}
	out := &inventoryifacev1.IngredientCounts{}
	for _, x := range []struct {
		f   inventoryifacev1.IngredientFilter
		dst *int32
	}{
		{inventoryifacev1.IngredientFilter_INGREDIENT_FILTER_ALL, &out.All},
		{inventoryifacev1.IngredientFilter_INGREDIENT_FILTER_TO_BUY, &out.ToBuy},
		{inventoryifacev1.IngredientFilter_INGREDIENT_FILTER_MINUS, &out.Minus},
		{inventoryifacev1.IngredientFilter_INGREDIENT_FILTER_UNUSED, &out.Unused},
		{inventoryifacev1.IngredientFilter_INGREDIENT_FILTER_ARCHIVED, &out.Archived},
	} {
		var n int64
		if err := applyFilter(searchFilter(db, ingredientBase(db, wh), req.Msg.Query), x.f).Count(&n).Error; err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		*x.dst = int32(n)
	}
	return connect.NewResponse(&inventoryifacev1.GetIngredientCountsResponse{Counts: out}), nil
}
