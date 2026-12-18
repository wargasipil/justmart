package recipe

import (
	"context"

	"connectrpc.com/connect"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/auth"
)

// RemoveRecipeLine deletes a line. Past sales keep their movements: what a
// sale drew is in the stock ledger, never re-derived from the recipe.
func (s *RecipeService) RemoveRecipeLine(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.RemoveRecipeLineRequest],
) (*connect.Response[inventoryifacev1.RemoveRecipeLineResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	db := s.db.WithContext(ctx)
	l, err := loadLine(db, req.Msg.Id)
	if err != nil {
		return nil, err
	}
	if err := db.Delete(l).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	p, err := loadProduct(db, l.ProductID)
	if err != nil {
		return nil, err
	}
	out, err := costing(ctx, s.db, caller, p)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&inventoryifacev1.RemoveRecipeLineResponse{Recipe: out}), nil
}
