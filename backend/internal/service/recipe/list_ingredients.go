package recipe

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/service/common"
)

// ListIngredients pages the INGREDIENT products with their stock in the
// caller's active warehouse: minus first, then at/below the minimum, then by
// name (what needs action first).
func (s *RecipeService) ListIngredients(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.ListIngredientsRequest],
) (*connect.Response[inventoryifacev1.ListIngredientsResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	limit, offset := common.NormPage(req.Msg.Limit, req.Msg.Offset)
	db := s.db.WithContext(ctx)
	wh, err := common.ResolveWarehouse(ctx, db, caller)
	if err != nil {
		return nil, err
	}
	list := func() *gorm.DB {
		return applyFilter(searchFilter(db, ingredientBase(db, wh), req.Msg.Query), req.Msg.Filter)
	}
	var total int64
	if err := list().Count(&total).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	var rows []ingredientRow
	if err := list().Select("t.*").
		Order("CASE WHEN " + predMinus + " THEN 0 WHEN " + predLow + " THEN 1 ELSE 2 END, t.name, t.id").
		Limit(limit).Offset(offset).Scan(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out, err := toIngredients(db, rows)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&inventoryifacev1.ListIngredientsResponse{Ingredients: out, Total: int32(total)}), nil
}
