package recipe

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// ListRecipeUses pages the items whose recipe uses a component ("Dipakai
// di"), by name, archived items too (marked).
func (s *RecipeService) ListRecipeUses(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.ListRecipeUsesRequest],
) (*connect.Response[inventoryifacev1.ListRecipeUsesResponse], error) {
	limit, offset := common.NormPage(req.Msg.Limit, req.Msg.Offset)
	db := s.db.WithContext(ctx)
	if _, err := loadProduct(db, req.Msg.ComponentId); err != nil {
		return nil, err
	}
	base := func() *gorm.DB {
		return db.Table("product_recipe_items AS r").
			Joins("JOIN products m ON m.id = r.product_id").
			Where("r.component_product_id = ?", req.Msg.ComponentId)
	}
	var total int64
	if err := base().Count(&total).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	type row struct {
		ProductID string `gorm:"column:product_id"`
		SKU       string `gorm:"column:sku"`
		Name      string `gorm:"column:name"`
		QtyBase   int64  `gorm:"column:qty_base"`
		Active    bool   `gorm:"column:active"`
	}
	var rows []row
	if err := base().Select("m.id AS product_id, m.sku AS sku, m.name AS name, r.qty_base AS qty_base, m.active AS active").
		Order("m.name, m.id").Limit(limit).Offset(offset).Scan(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := &inventoryifacev1.ListRecipeUsesResponse{Total: int32(total)}
	for _, r := range rows {
		out.Uses = append(out.Uses, &inventoryifacev1.RecipeUse{ProductId: r.ProductID, Sku: r.SKU, Name: r.Name, QtyBase: r.QtyBase, Active: r.Active})
	}
	return connect.NewResponse(out), nil
}
