package kitchen_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	tablesvc "github.com/justmart/backend/internal/service/table"
)

// acceptance: RESTO-91
func TestListReady_SiapForTheWaiterAndTheTableCard(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	nasi := e.dish(t, "Nasi Goreng", "")
	tables := tablesvc.NewTableService(e.db, e.sales)
	area, err := tables.CreateArea(e.ctx, connect.NewRequest(&posifacev1.CreateAreaRequest{Name: "Dalam"}))
	require.NoError(t, err)
	tb, err := tables.CreateTable(e.ctx, connect.NewRequest(&posifacev1.CreateTableRequest{AreaId: area.Msg.Area.Id, Name: "4", Seats: 4}))
	require.NoError(t, err)
	_, wctx := e.user(t, common.RoleWaiter, "Andi")
	opened, err := tables.OpenTable(wctx, connect.NewRequest(&posifacev1.OpenTableRequest{TableId: tb.Msg.Table.Id, GuestCount: 2}))
	require.NoError(t, err)
	billID := opened.Msg.Bills[0].Id
	_, err = e.sales.AddItem(wctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: billID, ProductId: nasi, Qty: 2}))
	require.NoError(t, err)
	_, err = e.sales.SendSale(wctx, connect.NewRequest(&posifacev1.SendSaleRequest{SaleId: billID}))
	require.NoError(t, err)
	counter := e.send(t, e.ctx, line{nasi, 1})

	ready := func() []*posifacev1.ReadyOrder {
		r, err := e.svc.ListReady(wctx, connect.NewRequest(&posifacev1.ListReadyRequest{}))
		require.NoError(t, err)
		return r.Msg.Orders
	}
	require.Empty(t, ready())
	for _, tk := range e.open(t) {
		e.finish(t, tk.Id)
	}
	got := ready()
	require.Len(t, got, 2)
	byID := map[string]*posifacev1.ReadyOrder{}
	for _, o := range got {
		byID[o.SaleId] = o
	}
	require.Equal(t, "4", byID[billID].TableName)
	require.Equal(t, "Andi", byID[billID].WaiterName)
	require.Equal(t, counter.QueueNo, byID[counter.Id].QueueNo)

	// The table card says "Siap 1".
	floor, err := tables.GetFloor(wctx, connect.NewRequest(&posifacev1.GetFloorRequest{}))
	require.NoError(t, err)
	require.Equal(t, int32(1), floor.Msg.Tables[0].ReadyCount)

	// Antar: Diantar, off the list and the card.
	_, err = e.svc.MarkServed(wctx, connect.NewRequest(&posifacev1.MarkServedRequest{SaleId: billID}))
	require.NoError(t, err)
	require.Len(t, ready(), 1)
	floor, err = tables.GetFloor(wctx, connect.NewRequest(&posifacev1.GetFloorRequest{}))
	require.NoError(t, err)
	require.Zero(t, floor.Msg.Tables[0].ReadyCount)
	var s model.Sale
	require.NoError(t, e.db.Where("id = ?", billID).First(&s).Error)
	require.NotNil(t, s.ServedAt)
}
