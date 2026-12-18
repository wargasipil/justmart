package recipe

import (
	"context"
	"time"

	"connectrpc.com/connect"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/service/common"
)

// GetIngredient: one ingredient's row plus what sales drew of it in the last
// 30 days in the active warehouse (net of refunds that restocked it), for the
// "Pakai rata-rata" tile.
func (s *RecipeService) GetIngredient(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.GetIngredientRequest],
) (*connect.Response[inventoryifacev1.GetIngredientResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	row, err := oneIngredient(ctx, s.db, caller, req.Msg.ProductId)
	if err != nil {
		return nil, err
	}
	db := s.db.WithContext(ctx)
	wh, err := common.ResolveWarehouse(ctx, db, caller)
	if err != nil {
		return nil, err
	}
	var used int64
	if err := db.Table("stock_movements AS sm").Joins("JOIN batches b ON b.id = sm.batch_id").
		Where("b.product_id = ? AND sm.warehouse_id = ? AND sm.type IN ? AND sm.created_at >= ?",
			row.Id, wh, []string{common.MovementTypeSale, common.MovementTypeReturn}, time.Now().AddDate(0, 0, -30)).
		Select("COALESCE(-SUM(sm.qty), 0)").Scan(&used).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if used < 0 {
		used = 0
	}
	row.Used_30D = used
	return connect.NewResponse(&inventoryifacev1.GetIngredientResponse{Ingredient: row}), nil
}
