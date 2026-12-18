package sale_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	salesvc "github.com/justmart/backend/internal/service/sale"
)

// The recipe engine at the till (card R2, decision 2 and 14).

// recipeLine puts qty base units of component into item's recipe.
func recipeLine(t *testing.T, db *gorm.DB, item, component string, qty int64) {
	t.Helper()
	require.NoError(t, db.Create(&model.ProductRecipeItem{ProductID: item, ComponentProductID: component, QtyBase: qty}).Error)
}

func ingredientOf(t *testing.T, db *gorm.DB, sku, name string) string {
	t.Helper()
	id := seedProduct(t, db, sku, name, 0)
	require.NoError(t, db.Model(&model.Product{}).Where("id = ?", id).Update("product_kind", common.ProductKindIngredient).Error)
	return id
}

// lotAt receives qty of productID at cost per base unit, expiring/received as given.
func lotAt(t *testing.T, db *gorm.DB, productID, userID string, qty int32, cost int64, expiry time.Time, receivedDaysAgo int) string {
	t.Helper()
	b := model.Batch{ProductID: productID, BatchNumber: "L", ExpiryDate: expiry, CostPrice: cost,
		ReceivedAt: time.Now().AddDate(0, 0, -receivedDaysAgo)}
	require.NoError(t, db.Create(&b).Error)
	require.NoError(t, db.Create(&model.StockMovement{BatchID: b.ID, Qty: qty, Type: "PURCHASE", UserID: userID, WarehouseID: mainWarehouseID}).Error)
	return b.ID
}

func stockOf(t *testing.T, db *gorm.DB, productID string) int64 {
	t.Helper()
	m, err := common.StockByProduct(db, mainWarehouseID, []string{productID})
	require.NoError(t, err)
	return m[productID]
}

func sellOne(t *testing.T, svc *salesvc.SaleService, ctx context.Context, productID string, qty int32) string {
	t.Helper()
	id := startDraft(t, svc, ctx)
	_, err := svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: id, ProductId: productID, Qty: qty}))
	require.NoError(t, err)
	_, err = svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{
		SaleId: id, PaymentSource: posifacev1.PaymentSource_PAYMENT_SOURCE_NON_CASH,
	}))
	require.NoError(t, err)
	return id
}

// acceptance: RESTO-14
func TestCompleteSale_RecipeItemDrawsItsIngredientsFEFO(t *testing.T) {
	t.Parallel()
	svc, ctx, db, owner := newSaleSvc(t)
	dish := seedProduct(t, db, "MN-1", "Nasi Goreng", 32000)
	rice := ingredientOf(t, db, "BB-1", "Nasi putih")
	egg := ingredientOf(t, db, "BB-2", "Telur")
	recipeLine(t, db, dish, rice, 200)
	recipeLine(t, db, dish, egg, 1)
	// Two rice lots: the one expiring first goes first (FEFO).
	soon := lotAt(t, db, rice, owner, 300, 14, time.Now().AddDate(0, 0, 5), 3)
	later := lotAt(t, db, rice, owner, 1000, 16, time.Now().AddDate(0, 1, 0), 1)
	lotAt(t, db, egg, owner, 10, 2100, common.NoExpiryDate, 1)

	saleID := sellOne(t, svc, ctx, dish, 2)
	require.Equal(t, int64(900), stockOf(t, db, rice))
	require.Equal(t, int64(8), stockOf(t, db, egg))

	var mvs []model.StockMovement
	require.NoError(t, db.Where("type = ?", "SALE").Order("created_at, id").Find(&mvs).Error)
	var item model.SaleItem
	require.NoError(t, db.Where("sale_id = ?", saleID).First(&item).Error)
	byLot := map[string]int32{}
	for _, m := range mvs {
		require.NotNil(t, m.SaleItemID)
		require.Equal(t, item.ID, *m.SaleItemID) // every movement is the dish's line
		byLot[m.BatchID] += m.Qty
	}
	require.Equal(t, int32(-300), byLot[soon])
	require.Equal(t, int32(-100), byLot[later])
	// The dish has no lot of its own and none was touched.
	var dishLots int64
	require.NoError(t, db.Model(&model.Batch{}).Where("product_id = ?", dish).Count(&dishLots).Error)
	require.Zero(t, dishLots)

	// COGS = the ingredients' lot cost: 300x14 + 100x16 + 2x2100.
	var cogs int64
	require.NoError(t, db.Raw(`SELECT COALESCE(SUM(-sm.qty * b.cost_price), 0) FROM stock_movements sm
		JOIN batches b ON b.id = sm.batch_id WHERE sm.sale_item_id = ? AND sm.type = 'SALE'`, item.ID).Scan(&cogs).Error)
	require.Equal(t, int64(300*14+100*16+2*2100), cogs)
}

// acceptance: RESTO-15
func TestCompleteSale_ShortIngredientGoesMinusNeverBlocks(t *testing.T) {
	t.Parallel()
	svc, ctx, db, owner := newSaleSvc(t)
	dish := seedProduct(t, db, "MN-1", "Nasi Goreng", 32000)
	cracker := ingredientOf(t, db, "BB-1", "Kerupuk")
	recipeLine(t, db, dish, cracker, 2)
	lotAt(t, db, cracker, owner, 1, 300, common.NoExpiryDate, 2)
	// An expired lot is never drawn, even for a recipe.
	lotAt(t, db, cracker, owner, 5, 250, time.Now().AddDate(0, 0, -3), 30)

	sellOne(t, svc, ctx, dish, 2) // needs 4, the books have 1 sellable
	require.Equal(t, int64(-3+5), stockOf(t, db, cracker))

	var deficit model.Batch
	require.NoError(t, db.Where("product_id = ? AND is_deficit = ?", cracker, true).First(&deficit).Error)
	require.Equal(t, common.DeficitBatchNumber, deficit.BatchNumber)
	require.Equal(t, int64(300), deficit.CostPrice) // the latest purchase price
	q, err := common.BatchQtyInWarehouse(ctx, db, deficit.ID, mainWarehouseID)
	require.NoError(t, err)
	require.Equal(t, int64(-3), q)

	// A second short sale reuses the same deficit lot.
	sellOne(t, svc, ctx, dish, 1)
	var n int64
	require.NoError(t, db.Model(&model.Batch{}).Where("product_id = ? AND is_deficit = ?", cracker, true).Count(&n).Error)
	require.Equal(t, int64(1), n)

	// A product sold as itself is still refused when short.
	soap := seedProduct(t, db, "RT-1", "Sabun", 5000)
	id := startDraft(t, svc, ctx)
	_, err = svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: id, ProductId: soap, Qty: 1}))
	require.NoError(t, err)
	_, err = svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: id, PaymentSource: posifacev1.PaymentSource_PAYMENT_SOURCE_NON_CASH}))
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
	require.Contains(t, err.Error(), "sale.insufficient_stock")
}

// acceptance: RESTO-17
func TestRefundSale_RecipeIngredientsStayUsedUnlessAsked(t *testing.T) {
	t.Parallel()
	svc, ctx, db, owner := newSaleSvc(t)
	dish := seedProduct(t, db, "MN-1", "Es kopi", 22000)
	water := seedProduct(t, db, "MN-2", "Air mineral", 5000) // sold as itself
	beans := ingredientOf(t, db, "BB-1", "Kopi")
	recipeLine(t, db, dish, beans, 18)
	lotAt(t, db, beans, owner, 100, 210, common.NoExpiryDate, 1)
	lotAt(t, db, water, owner, 10, 2500, common.NoExpiryDate, 1)

	id := startDraft(t, svc, ctx)
	for _, p := range []string{dish, water} {
		_, err := svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: id, ProductId: p, Qty: 1}))
		require.NoError(t, err)
	}
	_, err := svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: id, PaymentSource: posifacev1.PaymentSource_PAYMENT_SOURCE_NON_CASH}))
	require.NoError(t, err)
	require.Equal(t, int64(82), stockOf(t, db, beans))

	_, err = svc.RefundSale(ctx, connect.NewRequest(&posifacev1.RefundSaleRequest{SaleId: id, Reason: "salah pesan", Restock: true}))
	require.NoError(t, err)
	require.Equal(t, int64(82), stockOf(t, db, beans)) // the coffee was made: not back
	require.Equal(t, int64(10), stockOf(t, db, water)) // the bottle is back

	id2 := sellOne(t, svc, ctx, dish, 1)
	require.Equal(t, int64(64), stockOf(t, db, beans))
	_, err = svc.RefundSale(ctx, connect.NewRequest(&posifacev1.RefundSaleRequest{SaleId: id2, Restock: true, RestockIngredients: true}))
	require.NoError(t, err)
	require.Equal(t, int64(82), stockOf(t, db, beans))
}

// acceptance: RESTO-18
func TestAddItem_SoldOutOrOutsideItsHoursIsRefused(t *testing.T) {
	t.Parallel()
	svc, ctx, db, _ := newSaleSvc(t)
	dish := seedProduct(t, db, "MN-1", "Bubur ayam", 15000)
	id := startDraft(t, svc, ctx)
	add := func() error {
		_, err := svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: id, ProductId: dish, Qty: 1}))
		return err
	}
	require.NoError(t, db.Model(&model.Product{}).Where("id = ?", dish).Update("sold_out", true).Error)
	err := add()
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
	require.Contains(t, err.Error(), salesvc.ProductSoldOutToken)

	// Sold only on a day other than today.
	other := int32(1) << uint((int(time.Now().Weekday())+6+1)%7)
	require.NoError(t, db.Model(&model.Product{}).Where("id = ?", dish).Updates(map[string]any{"sold_out": false, "sell_days": other}).Error)
	err = add()
	require.Contains(t, err.Error(), salesvc.ProductNotSoldNowToken)

	require.NoError(t, db.Model(&model.Product{}).Where("id = ?", dish).Update("sell_days", 0).Error)
	require.NoError(t, add())
}
