package stock

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// enrichMovements fills the display fields of one page of movements (product,
// lot, warehouse and user names, balance_after) with a fixed handful of
// batch-loaded queries, never one per row. Every movement must carry its
// BatchId / WarehouseId / UserId (movementToProto sets them).
func enrichMovements(ctx context.Context, db *gorm.DB, mvs []*inventoryifacev1.StockMovement) error {
	if len(mvs) == 0 {
		return nil
	}
	db = db.WithContext(ctx)
	var batchIDs, warehouseIDs, userIDs, movementIDs []string
	for _, m := range mvs {
		batchIDs = append(batchIDs, m.BatchId)
		warehouseIDs = append(warehouseIDs, m.WarehouseId)
		userIDs = append(userIDs, m.UserId)
		movementIDs = append(movementIDs, m.Id)
	}
	batchIDs = uniqIDs(batchIDs)
	warehouseIDs = uniqIDs(warehouseIDs)
	userIDs = uniqIDs(userIDs)

	// Lots + their products.
	var batches []model.Batch
	if err := db.Where("id IN ?", batchIDs).Find(&batches).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	batchByID := make(map[string]*model.Batch, len(batches))
	var productIDs []string
	for i := range batches {
		batchByID[batches[i].ID] = &batches[i]
		productIDs = append(productIDs, batches[i].ProductID)
	}
	productByID := map[string]*model.Product{}
	if productIDs = uniqIDs(productIDs); len(productIDs) > 0 {
		var products []model.Product
		if err := db.Select("id, name, sku, unit").Where("id IN ?", productIDs).Find(&products).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		for i := range products {
			productByID[products[i].ID] = &products[i]
		}
	}

	// Warehouses.
	var warehouses []model.Warehouse
	if err := db.Select("id, name").Where("id IN ?", warehouseIDs).Find(&warehouses).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	warehouseName := make(map[string]string, len(warehouses))
	for _, w := range warehouses {
		warehouseName[w.ID] = w.Name
	}

	// Users: name, falling back to email.
	var users []model.User
	if err := db.Select("id, name, email").Where("id IN ?", userIDs).Find(&users).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	userName := make(map[string]string, len(users))
	for _, u := range users {
		if u.Name != "" {
			userName[u.ID] = u.Name
		} else {
			userName[u.ID] = u.Email
		}
	}

	// balance_after: a running SUM per (lot, warehouse) ordered by created_at,
	// then id -- a window function, which both engines run (SQLite >= 3.25).
	// The inner query reads the whole history of the page's lots in the page's
	// warehouses (the running sum needs every earlier row); the outer filter
	// keeps only the page's rows.
	running := db.Table("stock_movements").
		Select("id, SUM(qty) OVER (PARTITION BY batch_id, warehouse_id "+
			"ORDER BY created_at, id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS balance").
		Where("batch_id IN ? AND warehouse_id IN ?", batchIDs, warehouseIDs)
	var balances []struct {
		ID      string `gorm:"column:id"`
		Balance int64  `gorm:"column:balance"`
	}
	if err := db.Table("(?) AS r", running).
		Select("r.id AS id, r.balance AS balance").
		Where("r.id IN ?", movementIDs).
		Scan(&balances).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	balanceByID := make(map[string]int64, len(balances))
	for _, b := range balances {
		balanceByID[b.ID] = b.Balance
	}

	for _, m := range mvs {
		if b := batchByID[m.BatchId]; b != nil {
			m.BatchNumber = b.BatchNumber
			m.ExpiryDate = b.ExpiryDate.Format(common.DateLayout)
			m.ProductId = b.ProductID
			if p := productByID[b.ProductID]; p != nil {
				m.ProductName = p.Name
				m.ProductSku = p.SKU
				m.BaseUnit = p.Unit
			}
		}
		m.WarehouseName = warehouseName[m.WarehouseId]
		m.UserName = userName[m.UserId]
		m.BalanceAfter = balanceByID[m.Id]
	}
	return nil
}

// uniqIDs drops blanks and duplicates. Not common.DedupeIDs: that caps at 500
// (a Resolve limit), and a 1000-row page can reference more lots than that.
func uniqIDs(ids []string) []string {
	seen := make(map[string]bool, len(ids))
	out := make([]string, 0, len(ids))
	for _, id := range ids {
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		out = append(out, id)
	}
	return out
}
