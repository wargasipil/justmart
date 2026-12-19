package modifier_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
	modsvc "github.com/justmart/backend/internal/service/modifier"
)

// soldLine puts a sale line that picked optionID (frozen name "Telur ceplok").
func soldLine(t *testing.T, e env, dish, optionID string) string {
	t.Helper()
	s := model.Sale{CashierUserID: e.ownerID, Status: "DRAFT"}
	require.NoError(t, e.db.Create(&s).Error)
	it := model.SaleItem{SaleID: s.ID, ProductID: dish, Qty: 1, BaseQty: 1, UnitFactor: 1}
	require.NoError(t, e.db.Create(&it).Error)
	require.NoError(t, e.db.Create(&model.SaleItemOption{SaleItemID: it.ID, OptionID: &optionID, GroupName: "Tambahan", Name: "Telur ceplok", PriceDelta: 4000}).Error)
	return it.ID
}

// acceptance: RESTO-58
func TestDeleteOption_KeepsWhatWasSold(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dish := e.dish(t, "MN-1", "Nasi Goreng", 32000)
	egg := e.ingredient(t, "BB-1", "Telur", "butir")
	g, _ := e.group(t, dish, "Tambahan", false, 3)
	telur, _ := e.option(t, g, "Telur ceplok", 4000, false)
	e.option(t, g, "Kerupuk", 2000, false)
	_, err := e.svc.AddOptionIngredient(e.ctx, connect.NewRequest(&inventoryifacev1.AddOptionIngredientRequest{OptionId: telur, ComponentId: egg, QtyBase: 1}))
	require.NoError(t, err)
	itemID := soldLine(t, e, dish, telur)

	r, err := e.svc.DeleteOption(e.ctx, connect.NewRequest(&inventoryifacev1.DeleteOptionRequest{Id: telur}))
	require.NoError(t, err)
	require.Len(t, r.Msg.Options.Groups[0].Options, 1)
	var left []model.SaleItemOption
	require.NoError(t, e.db.Where("sale_item_id = ?", itemID).Find(&left).Error)
	require.Len(t, left, 1)
	require.Equal(t, "Telur ceplok", left[0].Name)
	require.Nil(t, left[0].OptionID)
	var n int64
	require.NoError(t, e.db.Model(&model.MenuOptionIngredient{}).Count(&n).Error)
	require.Zero(t, n)

	_, err = e.svc.DeleteOption(e.ctx, connect.NewRequest(&inventoryifacev1.DeleteOptionRequest{Id: telur}))
	requireToken(t, err, connect.CodeNotFound, modsvc.TokenOptionNotFound)
}
