package recipe

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/service/common"
)

// GetPortions answers, for every active item with a recipe, how many whole
// portions its ingredients' stock in the caller's warehouse still makes: the
// fewest any one ingredient allows (stock / qty per portion, rounded down,
// never below 0). The Kasir shows it as "Sisa 3" (card R5). It is advice
// only: a recipe item sells on into minus stock (decision 2), so nothing
// here limits a sale. Stock is the same figure Bahan baku shows (every
// movement of the warehouse, a deficit lot's minus included).
func (s *RecipeService) GetPortions(
	ctx context.Context,
	_ *connect.Request[inventoryifacev1.GetPortionsRequest],
) (*connect.Response[inventoryifacev1.GetPortionsResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	db := s.db.WithContext(ctx)
	wh, err := common.ResolveWarehouse(ctx, db, caller)
	if err != nil {
		return nil, err
	}

	type line struct {
		ProductID   string `gorm:"column:product_id"`
		ComponentID string `gorm:"column:component_id"`
		QtyBase     int64  `gorm:"column:qty_base"`
		Stock       int64  `gorm:"column:stock"`
	}
	stockSub := db.Session(&gorm.Session{NewDB: true}).Table("stock_movements AS sm").
		Select("b.product_id AS product_id, SUM(sm.qty) AS qty").
		Joins("JOIN batches b ON b.id = sm.batch_id").
		Where("sm.warehouse_id = ?", wh).
		Group("b.product_id")
	var lines []line
	if err := db.Table("product_recipe_items AS r").
		Select("r.product_id AS product_id, r.component_product_id AS component_id, r.qty_base AS qty_base, COALESCE(s.qty, 0) AS stock").
		Joins("JOIN products m ON m.id = r.product_id").
		Joins("LEFT JOIN (?) AS s ON s.product_id = r.component_product_id", stockSub).
		Where("m.active = ?", true).
		Order("r.product_id, r.component_product_id").
		Scan(&lines).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	out := &inventoryifacev1.GetPortionsResponse{}
	idx := map[string]int{}
	for _, l := range lines {
		n := portionsOf(l.Stock, l.QtyBase)
		i, ok := idx[l.ProductID]
		if !ok {
			idx[l.ProductID] = len(out.Items)
			out.Items = append(out.Items, &inventoryifacev1.ItemPortions{ProductId: l.ProductID, Portions: n})
			continue
		}
		if n < out.Items[i].Portions {
			out.Items[i].Portions = n
		}
	}
	return connect.NewResponse(out), nil
}

// portionsOf is how many whole portions stock makes at need per portion
// (0 when the stock is out or minus, or the need is not positive).
func portionsOf(stock, need int64) int64 {
	if stock <= 0 || need <= 0 {
		return 0
	}
	return stock / need
}
