package recipe

import (
	"context"
	"time"

	"connectrpc.com/connect"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// GetMenuItem: base units sold in the last 30 days and the 30 before
// (completed sales, every warehouse), the availability and the recipe size.
func (s *RecipeService) GetMenuItem(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.GetMenuItemRequest],
) (*connect.Response[inventoryifacev1.GetMenuItemResponse], error) {
	db := s.db.WithContext(ctx)
	p, err := loadProduct(db, req.Msg.ProductId)
	if err != nil {
		return nil, err
	}
	now := time.Now()
	sold := func(from, to time.Time) (int64, error) {
		var n int64
		err := db.Table("sale_items AS si").Joins("JOIN sales s ON s.id = si.sale_id").
			Where("si.product_id = ? AND s.status = ? AND s.completed_at >= ? AND s.completed_at < ?", p.ID, "COMPLETED", from, to).
			Select("COALESCE(SUM(si.base_qty), 0)").Scan(&n).Error
		return n, err
	}
	last, err := sold(now.AddDate(0, 0, -30), now.Add(time.Minute))
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	prev, err := sold(now.AddDate(0, 0, -60), now.AddDate(0, 0, -30))
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	var lines int64
	if err := db.Model(&model.ProductRecipeItem{}).Where("product_id = ?", p.ID).Count(&lines).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return connect.NewResponse(&inventoryifacev1.GetMenuItemResponse{Item: &inventoryifacev1.MenuItemInfo{
		ProductId:    p.ID,
		Sold_30D:     last,
		SoldPrev_30D: prev,
		Availability: availabilityOf(p, now),
		RecipeLines:  int32(lines),
	}}), nil
}
