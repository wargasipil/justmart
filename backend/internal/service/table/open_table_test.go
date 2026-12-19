package table_test

import (
	"sync"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// acceptance: RESTO-73
func TestOpenTable_FirstBillThenResume(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dalam := e.area(t, "Dalam")
	tbl := e.table(t, dalam, "4", 4)

	r := e.open(t, tbl, 5)
	require.False(t, r.Resumed)
	require.Len(t, r.Bills, 1)
	bill := r.Bills[0]
	require.Equal(t, "A", bill.BillLabel)
	require.Equal(t, tbl, bill.TableId)
	require.Equal(t, "4", bill.TableName)
	require.Equal(t, int32(5), bill.GuestCount)
	require.Equal(t, posifacev1.OrderType_ORDER_TYPE_DINE_IN, bill.OrderType)
	require.Equal(t, e.ownerID, bill.WaiterUserId)
	require.Equal(t, int32(1), r.Table.BillCount)
	require.Equal(t, int32(5), r.Table.GuestCount)

	again := e.open(t, tbl, 2)
	require.True(t, again.Resumed, "a taken table answers with its bills")
	require.Equal(t, bill.Id, again.Bills[0].Id)
	require.Equal(t, int32(5), again.Table.GuestCount)

	_, err := e.svc.OpenTable(e.ctx, connect.NewRequest(&posifacev1.OpenTableRequest{TableId: tbl, GuestCount: -1}))
	require.Equal(t, "table.guests_invalid", tokenOf(err))
}

// acceptance: RESTO-73
func TestOpenTable_TwoAtOnceOneBill(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	tbl := e.table(t, e.area(t, "Dalam"), "1", 2)
	var wg sync.WaitGroup
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, _ = e.svc.OpenTable(e.ctx, connect.NewRequest(&posifacev1.OpenTableRequest{TableId: tbl, GuestCount: 2}))
		}()
	}
	wg.Wait()
	var n int64
	require.NoError(t, e.db.Model(&model.Sale{}).Where("table_id = ? AND status = ?", tbl, common.SaleStatusDraft).Count(&n).Error)
	require.Equal(t, int64(1), n)
}
