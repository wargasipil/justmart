package recipe

import (
	"context"
	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	"github.com/justmart/backend/internal/errs"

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
		return nil, errs.Invalid(TokenMinStockInvalid, &errorifacev1.InvalidFieldErr{Field: "min_stock", Rule: "range", Min: 0, Max: 1_000_000_000})
	}
	db := s.db.WithContext(ctx)
	p, err := loadProduct(db, req.Msg.ProductId)
	if err != nil {
		return nil, err
	}
	if common.NormalizeProductKind(p.ProductKind) != common.ProductKindIngredient {
		return nil, errNotIngredient(p)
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
