package recipe

import (
	"context"

	"connectrpc.com/connect"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/service/common"
)

// SetMinStock sets an ingredient's stock minimum (base units; 0 = none): at or
// below it the Bahan baku list says "Hampir habis".
func (s *RecipeService) SetMinStock(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.SetMinStockRequest],
) (*connect.Response[inventoryifacev1.SetMinStockResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	if req.Msg.MinStock < 0 || req.Msg.MinStock > 1_000_000_000 {
		return nil, common.TokenError(connect.CodeInvalidArgument, TokenMinStockInvalid)
	}
	db := s.db.WithContext(ctx)
	p, err := loadProduct(db, req.Msg.ProductId)
	if err != nil {
		return nil, err
	}
	if common.NormalizeProductKind(p.ProductKind) != common.ProductKindIngredient {
		return nil, common.TokenError(connect.CodeFailedPrecondition, TokenNotIngredient)
	}
	if err := db.Model(p).Update("min_stock", req.Msg.MinStock).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	row, err := oneIngredient(ctx, s.db, caller, p.ID)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&inventoryifacev1.SetMinStockResponse{Ingredient: row}), nil
}
