package recipe

import (
	"context"

	"connectrpc.com/connect"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/auth"
)

// GetRecipe returns an item's recipe with today's costing: each line's latest
// purchase price and cost, the stock in the active warehouse, the HPP and the
// food cost against the category's target. Any product may be asked (an
// ingredient simply has no lines).
func (s *RecipeService) GetRecipe(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.GetRecipeRequest],
) (*connect.Response[inventoryifacev1.GetRecipeResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	p, err := loadProduct(s.db.WithContext(ctx), req.Msg.ProductId)
	if err != nil {
		return nil, err
	}
	out, err := costing(ctx, s.db, caller, p)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&inventoryifacev1.GetRecipeResponse{Recipe: out}), nil
}
