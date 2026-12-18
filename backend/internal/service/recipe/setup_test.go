package recipe_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	recipesvc "github.com/justmart/backend/internal/service/recipe"
	"github.com/justmart/backend/internal/service/servicetest"
)

// Shared fixtures for the recipe suite (card R2). Engine-agnostic: rows go in
// through GORM on servicetest's DB, the MAIN warehouse is read at runtime.

type env struct {
	svc     *recipesvc.RecipeService
	db      *gorm.DB
	ctx     context.Context
	ownerID string
	mainWH  string
}

func newEnv(t *testing.T) env {
	t.Helper()
	db, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, db, cfg)
	var wh model.Warehouse
	require.NoError(t, db.Where("is_default = ?", true).First(&wh).Error)
	return env{
		svc:     recipesvc.NewRecipeService(db),
		db:      db,
		ctx:     servicetest.OwnerCtx(context.Background(), ownerID),
		ownerID: ownerID,
		mainWH:  wh.ID,
	}
}

func requireToken(t *testing.T, err error, code connect.Code, token string) {
	t.Helper()
	require.Error(t, err)
	var ce *connect.Error
	require.ErrorAs(t, err, &ce)
	require.Equal(t, code, ce.Code())
	require.Equal(t, token, ce.Message())
}

// item creates a menu item (ITEM) with its base unit at price.
func (e env) item(t *testing.T, sku, name string, price int64, categoryID string) string {
	t.Helper()
	p := model.Product{SKU: sku, Name: name, Unit: "porsi", UnitPrice: price, Active: true, ProductKind: common.ProductKindItem}
	if categoryID != "" {
		p.CategoryID = &categoryID
	}
	require.NoError(t, e.db.Create(&p).Error)
	require.NoError(t, e.db.Create(&model.ProductUnit{ProductID: p.ID, Name: "porsi", Factor: 1, IsBase: true, SellPrice: price, Sellable: true, Active: true}).Error)
	return p.ID
}

// ingredient creates a bahan baku kept in base (g) and bought in pack (kg x factor).
func (e env) ingredient(t *testing.T, sku, name, base, pack string, factor int64) string {
	t.Helper()
	p := model.Product{SKU: sku, Name: name, Unit: base, Active: true, ProductKind: common.ProductKindIngredient}
	require.NoError(t, e.db.Create(&p).Error)
	require.NoError(t, e.db.Create(&model.ProductUnit{ProductID: p.ID, Name: base, Factor: 1, IsBase: true, Sellable: false, Active: true}).Error)
	if pack != "" {
		require.NoError(t, e.db.Create(&model.ProductUnit{ProductID: p.ID, Name: pack, Factor: factor, Purchasable: true, SortOrder: 1, Active: true}).Error)
	}
	return p.ID
}

// lot receives qty base units of productID into MAIN at a pack cost
// (packPrice per packFactor base units), received daysAgo days ago.
func (e env) lot(t *testing.T, productID string, qty int32, packPrice, packFactor int64, daysAgo int) string {
	t.Helper()
	day := time.Now().AddDate(0, 0, -daysAgo)
	b := model.Batch{
		ProductID: productID, BatchNumber: "L", ExpiryDate: common.NoExpiryDate, ExpirySource: common.ExpirySourceNone,
		CostPrice: (packPrice + packFactor/2) / packFactor, CostPackPrice: packPrice, CostPackFactor: packFactor,
		ReceivedAt: time.Date(day.Year(), day.Month(), day.Day(), 0, 0, 0, 0, time.UTC),
	}
	require.NoError(t, e.db.Create(&b).Error)
	require.NoError(t, e.db.Create(&model.StockMovement{BatchID: b.ID, Qty: qty, Type: "PURCHASE", Reason: "test", UserID: e.ownerID, WarehouseID: e.mainWH}).Error)
	return b.ID
}

func (e env) add(t *testing.T, itemID, componentID string, qty int64) *inventoryifacev1.RecipeCosting {
	t.Helper()
	r, err := e.svc.AddRecipeLine(e.ctx, connect.NewRequest(&inventoryifacev1.AddRecipeLineRequest{ProductId: itemID, ComponentId: componentID, QtyBase: qty}))
	require.NoError(t, err)
	return r.Msg.Recipe
}

func (e env) category(t *testing.T, name string, parentID *string, target int32) string {
	t.Helper()
	c := model.Category{Name: name, ParentID: parentID, Active: true, FoodCostTargetBP: target}
	require.NoError(t, e.db.Create(&c).Error)
	return c.ID
}
