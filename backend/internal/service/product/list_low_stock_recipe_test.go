package product_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	productsvc "github.com/justmart/backend/internal/service/product"
	"github.com/justmart/backend/internal/service/servicetest"
)

// acceptance: RESTO-22
func TestListLowStock_OwnMinimumAndNoRecipeItems(t *testing.T) {
	t.Parallel()
	db, cfg := servicetest.New(t)
	owner := servicetest.EnsureOwner(t, db, cfg)
	ctx := servicetest.OwnerCtx(context.Background(), owner)
	svc := productsvc.NewProductService(db)
	var wh model.Warehouse
	require.NoError(t, db.Where("is_default = ?", true).First(&wh).Error)
	mk := func(sku string, kind string, min int64, stock int32) string {
		p := model.Product{SKU: sku, Name: sku, Unit: "g", Active: true, ProductKind: kind, MinStock: min}
		require.NoError(t, db.Create(&p).Error)
		if stock > 0 {
			b := model.Batch{ProductID: p.ID, ExpiryDate: common.NoExpiryDate, ReceivedAt: time.Now()}
			require.NoError(t, db.Create(&b).Error)
			require.NoError(t, db.Create(&model.StockMovement{BatchID: b.ID, Qty: stock, Type: "PURCHASE", UserID: owner, WarehouseID: wh.ID}).Error)
		}
		return p.ID
	}
	onion := mk("BAWANG", common.ProductKindIngredient, 2000, 600)  // under its own minimum
	rice := mk("BERAS", common.ProductKindIngredient, 25000, 42000) // above it (and above the threshold)
	plenty := mk("GULA", common.ProductKindIngredient, 0, 500)      // no minimum: the shop threshold (10)
	dish := mk("NASGOR", common.ProductKindItem, 0, 0)              // a recipe item, no stock of its own
	require.NoError(t, db.Create(&model.ProductRecipeItem{ProductID: dish, ComponentProductID: rice, QtyBase: 150}).Error)

	r, err := svc.ListLowStock(ctx, connect.NewRequest(&inventoryifacev1.ListLowStockRequest{Limit: 100}))
	require.NoError(t, err)
	ids := map[string]bool{}
	for _, p := range r.Msg.Products {
		ids[p.Id] = true
	}
	require.True(t, ids[onion])
	require.False(t, ids[rice])
	require.False(t, ids[plenty])
	require.False(t, ids[dish])
	require.Equal(t, int32(len(r.Msg.Products)), r.Msg.Total)
}
