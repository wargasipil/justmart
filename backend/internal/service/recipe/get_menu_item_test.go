package recipe_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// acceptance: RESTO-21
func TestGetMenuItem_SoldIn30DaysAndAvailability(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dish := e.item(t, "MN-1", "Nasi Goreng", 32000, "")
	sell := func(qty int32, daysAgo int, status string) {
		at := time.Now().AddDate(0, 0, -daysAgo)
		s := model.Sale{Status: status, CashierUserID: e.ownerID, WarehouseID: &e.mainWH, CompletedAt: &at}
		require.NoError(t, e.db.Create(&s).Error)
		require.NoError(t, e.db.Create(&model.SaleItem{SaleID: s.ID, ProductID: dish, Qty: qty, BaseQty: qty, UnitFactor: 1, UnitName: "porsi"}).Error)
	}
	sell(3, 1, "COMPLETED")
	sell(2, 20, "COMPLETED")
	sell(5, 40, "COMPLETED")
	sell(9, 2, "REFUNDED") // refunded: not counted

	r, err := e.svc.GetMenuItem(e.ctx, connect.NewRequest(&inventoryifacev1.GetMenuItemRequest{ProductId: dish}))
	require.NoError(t, err)
	require.Equal(t, int64(5), r.Msg.Item.Sold_30D)
	require.Equal(t, int64(5), r.Msg.Item.SoldPrev_30D)
	require.True(t, r.Msg.Item.Availability.AvailableNow)
	require.False(t, r.Msg.Item.Availability.SoldOut)

	_, err = e.svc.GetMenuItem(e.ctx, connect.NewRequest(&inventoryifacev1.GetMenuItemRequest{ProductId: "00000000-0000-0000-0000-00000000dead"}))
	requireToken(t, err, connect.CodeNotFound, "recipe.product_not_found")
}
