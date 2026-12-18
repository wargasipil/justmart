package warehouse

import (
	"context"
	"time"

	"connectrpc.com/connect"

	warehouseifacev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// expiringSoonDays is the "expiring soon" window of ListWarehouseStats: lots
// whose expiry falls between today and today+90 days (both inclusive).
const expiringSoonDays = 90

// ListWarehouseStats returns stock figures per requested warehouse, in three
// grouped queries over the ledger whatever the number of ids (never N+1):
//
//   - per product: on-hand per (warehouse, product) -> product_count and the
//     products above the low-stock threshold (low = active products minus those);
//   - per lot: on-hand + value per (warehouse, lot) -> stock_value and the
//     expiry counts;
//   - the active-product count.
//
// On-hand in a warehouse = SUM(stock_movements.qty) there (the ledger is the
// only stock store). stock_value = SUM(qty x batches.cost_price), the basis
// GetProduct's stock_valuation uses. The low-stock rule mirrors ListLowStock
// (active product, on-hand <= threshold, zero / never-stocked counts) per
// warehouse. Expiry dates are DATE columns: they are compared as YYYY-MM-DD
// keys (common.DayKeyExpr) against the shop-local today, like
// common.ExpiryPassed, so a lot is expired only once its date is BEFORE today.
func (s *WarehouseService) ListWarehouseStats(
	ctx context.Context,
	req *connect.Request[warehouseifacev1.ListWarehouseStatsRequest],
) (*connect.Response[warehouseifacev1.ListWarehouseStatsResponse], error) {
	ids := common.DedupeIDs(req.Msg.WarehouseIds)
	out := &warehouseifacev1.ListWarehouseStatsResponse{Stats: []*warehouseifacev1.WarehouseStats{}}
	if len(ids) == 0 {
		return connect.NewResponse(out), nil
	}
	db := s.db.WithContext(ctx)

	// Only warehouses that exist (active or archived) get a row.
	var found []string
	if err := db.Model(&model.Warehouse{}).Where("id IN ?", ids).Pluck("id", &found).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if len(found) == 0 {
		return connect.NewResponse(out), nil
	}
	exists := make(map[string]bool, len(found))
	for _, id := range found {
		exists[id] = true
	}

	threshold, err := common.GetLowStockThreshold(ctx, s.db)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	var activeProducts int64
	// A recipe item (card R2) keeps no stock of its own: never "low".
	if err := db.Model(&model.Product{}).Where("active = ?", true).
		Where("NOT EXISTS (SELECT 1 FROM product_recipe_items r WHERE r.product_id = products.id)").
		Count(&activeProducts).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	// Per (warehouse, product) on-hand, folded per warehouse.
	perProduct := db.Table("stock_movements AS sm").
		Select("sm.warehouse_id AS warehouse_id, p.id AS product_id, p.active AS active, SUM(sm.qty) AS qty").
		Joins("JOIN batches AS b ON b.id = sm.batch_id").
		Joins("JOIN products AS p ON p.id = b.product_id").
		Where("sm.warehouse_id IN ?", found).
		Group("sm.warehouse_id, p.id, p.active")
	var prodRows []struct {
		WarehouseID  string `gorm:"column:warehouse_id"`
		ProductCount int64  `gorm:"column:product_count"`
		AboveCount   int64  `gorm:"column:above_count"`
	}
	if err := db.Table("(?) AS t", perProduct).
		Select("t.warehouse_id AS warehouse_id, "+
			"SUM(CASE WHEN t.qty > 0 THEN 1 ELSE 0 END) AS product_count, "+
			"SUM(CASE WHEN t.active = ? AND t.qty > ? THEN 1 ELSE 0 END) AS above_count", true, threshold).
		Group("t.warehouse_id").
		Scan(&prodRows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	// Per (warehouse, lot) on-hand + value, folded per warehouse.
	now := time.Now()
	today := now.Format(common.DateLayout)
	soon := now.AddDate(0, 0, expiringSoonDays).Format(common.DateLayout)
	perLot := db.Table("stock_movements AS sm").
		Select("sm.warehouse_id AS warehouse_id, sm.batch_id AS batch_id, "+
			common.DayKeyExpr(s.db, "b.expiry_date")+" AS expiry, "+
			"SUM(sm.qty) AS qty, SUM(sm.qty * b.cost_price) AS value").
		Joins("JOIN batches AS b ON b.id = sm.batch_id").
		Where("sm.warehouse_id IN ?", found).
		Group("sm.warehouse_id, sm.batch_id, b.expiry_date")
	var lotRows []struct {
		WarehouseID  string `gorm:"column:warehouse_id"`
		StockValue   int64  `gorm:"column:stock_value"`
		ExpiringSoon int64  `gorm:"column:expiring_soon"`
		Expired      int64  `gorm:"column:expired"`
	}
	if err := db.Table("(?) AS t", perLot).
		Select("t.warehouse_id AS warehouse_id, "+
			"COALESCE(SUM(t.value), 0) AS stock_value, "+
			"SUM(CASE WHEN t.qty > 0 AND t.expiry >= ? AND t.expiry <= ? THEN 1 ELSE 0 END) AS expiring_soon, "+
			"SUM(CASE WHEN t.qty > 0 AND t.expiry < ? THEN 1 ELSE 0 END) AS expired", today, soon, today).
		Group("t.warehouse_id").
		Scan(&lotRows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	byID := make(map[string]*warehouseifacev1.WarehouseStats, len(found))
	for _, id := range ids { // request order
		if !exists[id] {
			continue
		}
		st := &warehouseifacev1.WarehouseStats{WarehouseId: id, LowStockCount: int32(activeProducts)}
		byID[id] = st
		out.Stats = append(out.Stats, st)
	}
	for _, r := range prodRows {
		if st := byID[r.WarehouseID]; st != nil {
			st.ProductCount = int32(r.ProductCount)
			st.LowStockCount = int32(activeProducts - r.AboveCount)
		}
	}
	for _, r := range lotRows {
		if st := byID[r.WarehouseID]; st != nil {
			st.StockValue = r.StockValue
			st.ExpiringSoonCount = int32(r.ExpiringSoon)
			st.ExpiredCount = int32(r.Expired)
		}
	}
	return connect.NewResponse(out), nil
}
