package restoreport_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/kitchen"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

func (e env) dashboard(t *testing.T) *posifacev1.GetRestoDashboardResponse {
	t.Helper()
	from, to := today()
	r, err := e.svc.GetRestoDashboard(e.ctx, connect.NewRequest(&posifacev1.GetRestoDashboardRequest{
		FromUnix: from, ToUnix: to, PrevFromUnix: from - 7*86400, PrevToUnix: to - 7*86400,
	}))
	require.NoError(t, err)
	return r.Msg
}

// acceptance: RESTO-116
func TestGetRestoDashboard_FiguresHoursTypesAndBestSellers(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kopi := e.category(t, "Kopi", 2500)
	es := e.dish(t, "Es Kopi Susu", kopi, 22_000, 5_000)
	kentang := e.dish(t, "Kentang Goreng", "", 20_000, 4_800)
	gf := e.channel(t, "GoFood", 2000)
	t1, t2 := e.table(t, "Meja 1"), e.table(t, "Meja 2")
	e.order(t, orderOpt{kind: dineIn, table: t1, at: at(19, 10)}, dishQty{es, 3})
	e.order(t, orderOpt{kind: takeaway, at: at(13, 0)}, dishQty{kentang, 1})
	e.order(t, orderOpt{channel: gf, at: at(19, 30)}, dishQty{es, 1})
	// Last week, the same day: one order.
	e.order(t, orderOpt{kind: takeaway, at: at(12, 0).AddDate(0, 0, -7)}, dishQty{kentang, 2})
	// A bill open on Meja 2 now.
	st, err := e.sales.StartSale(e.ctx, connect.NewRequest(&posifacev1.StartSaleRequest{}))
	require.NoError(t, err)
	require.NoError(t, e.db.Model(&model.Sale{}).Where("id = ?", st.Msg.Sale.Id).Update("table_id", t2).Error)

	d := e.dashboard(t)
	require.Equal(t, int64(3), d.Now.Orders)
	require.Equal(t, int64(66_000+20_000+22_000), d.Now.Sales)
	require.Equal(t, int64(15_000+4_800+5_000), d.Now.Hpp)
	require.Equal(t, int64(4_400), d.Now.Commission)
	require.Equal(t, d.Now.Sales-d.Now.Hpp-d.Now.Commission, d.Now.GrossProfit, "laba kotor = sales - HPP - ojol commission")
	require.Equal(t, int64(40_000), d.Prev.Sales)
	require.Equal(t, int64(1), d.Prev.Orders)

	require.Len(t, d.SalesByHour, 24)
	require.Equal(t, int64(88_000), d.SalesByHour[19])
	require.Equal(t, int64(20_000), d.SalesByHour[13])

	keys := []string{}
	for _, r := range d.OrderTypes {
		keys = append(keys, r.Key)
	}
	require.Equal(t, []string{"DINE_IN", "TAKEAWAY", "channel:" + gf}, keys, "ojol per channel")
	require.Equal(t, "GoFood", d.OrderTypes[2].Name)

	require.Equal(t, es, d.TopMenu[0].Key, "by portions")
	require.Equal(t, int64(4), d.TopMenu[0].Figures.Portions)
	require.Equal(t, int32(2273), d.TopMenu[0].Figures.FoodCostBp)
	require.Equal(t, int32(2500), d.TopMenu[0].Figures.TargetBp)

	require.Equal(t, int32(2), d.TablesTotal)
	require.Equal(t, int32(1), d.TablesInUse)
	require.Equal(t, int64(1), d.TableOrders)
}

// acceptance: RESTO-117
func TestGetRestoDashboard_PerluTindakan(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	d := e.dashboard(t)
	require.Empty(t, d.Actions, "nothing to do in a quiet shop")

	e.ingredient(t, "Kerupuk", "pcs", -4, 0)
	e.ingredient(t, "Telur", "butir", -1, 0)
	e.ingredient(t, "Susu", "ml", 300, 1000) // at or below its minimum
	e.ingredient(t, "Gula", "g", 5000, 1000) // fine
	meja := e.table(t, "Meja 4")
	st, err := e.sales.StartSale(e.ctx, connect.NewRequest(&posifacev1.StartSaleRequest{}))
	require.NoError(t, err)
	require.NoError(t, e.db.Model(&model.Sale{}).Where("id = ?", st.Msg.Sale.Id).
		Updates(map[string]any{"table_id": meja, "created_at": time.Now().Add(-96 * time.Minute)}).Error)
	require.NoError(t, e.db.Create(&model.KitchenTicket{WarehouseID: e.mainWH, SaleID: st.Msg.Sale.Id, Kind: kitchen.KindOrder,
		Status: kitchen.StatusOpen, Round: 1, PrintState: "NONE", CreatedAt: time.Now().Add(-18 * time.Minute)}).Error)
	drawer := model.CashDrawer{WarehouseID: e.mainWH, Name: "Laci 1", Active: true}
	require.NoError(t, e.db.Create(&drawer).Error)
	opened := time.Now().Add(-3 * time.Hour).Truncate(time.Second)
	require.NoError(t, e.db.Create(&model.CashShift{WarehouseID: e.mainWH, DrawerID: drawer.ID, Status: common.ShiftStatusOpen, OpenedBy: e.ownerID, OpenedAt: opened}).Error)

	d = e.dashboard(t)
	kinds := []posifacev1.RestoActionKind{}
	for _, a := range d.Actions {
		kinds = append(kinds, a.Kind)
	}
	require.Equal(t, []posifacev1.RestoActionKind{
		posifacev1.RestoActionKind_RESTO_ACTION_KIND_NEGATIVE_STOCK,
		posifacev1.RestoActionKind_RESTO_ACTION_KIND_LOW_STOCK,
		posifacev1.RestoActionKind_RESTO_ACTION_KIND_TABLE_LONG,
		posifacev1.RestoActionKind_RESTO_ACTION_KIND_KITCHEN,
		posifacev1.RestoActionKind_RESTO_ACTION_KIND_DRAWER_OPEN,
	}, kinds, "urgent first")
	neg := d.Actions[0]
	require.Equal(t, int32(2), neg.Count)
	require.Equal(t, "Kerupuk", neg.Name, "the furthest below zero")
	require.Equal(t, int64(4), neg.Qty)
	require.Equal(t, "pcs", neg.Unit)
	require.Equal(t, int32(1), d.Actions[1].Count)
	require.Equal(t, "Meja 4", d.Actions[2].Name)
	require.GreaterOrEqual(t, d.Actions[2].Minutes, int32(95))
	require.Equal(t, int32(1), d.Actions[3].Count)
	require.GreaterOrEqual(t, d.Actions[3].Minutes, int32(17))
	require.Equal(t, "Laci 1", d.Actions[4].Name)
	require.Equal(t, opened.Unix(), d.Actions[4].AtUnix)
	require.NotEmpty(t, d.Actions[4].Who)
}
