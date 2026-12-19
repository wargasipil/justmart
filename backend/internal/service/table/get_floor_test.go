package table_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// acceptance: RESTO-73
func TestGetFloor_AreasTablesAndOccupancy(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dalam := e.area(t, "Dalam")
	teras := e.area(t, "Teras")
	for _, n := range []string{"10", "2", "1"} {
		e.table(t, dalam, n, 2)
	}
	t1 := e.table(t, teras, "T1", 4)
	dish := e.dish(t, "nasi", 36_000)

	bill := e.open(t, t1, 3).Bills[0]
	e.add(t, e.ctx, bill.Id, dish, 2)
	_, err := e.sales.SendSale(e.ctx, connect.NewRequest(&posifacev1.SendSaleRequest{SaleId: bill.Id}))
	require.NoError(t, err)
	e.add(t, e.ctx, bill.Id, dish, 1) // one more, not sent yet

	// A take-away order waiting unpaid shows on its own button.
	take := model.Sale{CashierUserID: e.ownerID, Status: "DRAFT", WarehouseID: &e.mainWH, OrderType: "TAKEAWAY"}
	now := time.Now()
	take.SentAt = &now
	require.NoError(t, e.db.Create(&take).Error)

	r, err := e.svc.GetFloor(e.ctx, connect.NewRequest(&posifacev1.GetFloorRequest{}))
	require.NoError(t, err)
	f := r.Msg
	require.Len(t, f.Areas, 2)
	require.Equal(t, "Dalam", f.Areas[0].Name)
	require.Equal(t, int32(3), f.Areas[0].TableCount)
	names := []string{}
	for _, tb := range f.Tables {
		names = append(names, tb.Name)
	}
	require.Equal(t, []string{"1", "2", "10", "T1"}, names, "area by area, numbers in number order")
	tt := f.Tables[3]
	require.Equal(t, int32(1), tt.BillCount)
	require.Equal(t, int32(3), tt.GuestCount)
	require.Equal(t, int32(3), tt.ItemCount)
	require.Equal(t, int32(1), tt.UnsentCount)
	require.Equal(t, int64(108_000), tt.Total)
	require.NotZero(t, tt.OpenedAt)
	require.Zero(t, f.Tables[0].BillCount, "the others are free")
	require.Equal(t, int32(1), f.TakeawayOpen)
	require.Zero(t, f.OjolOpen)
}
