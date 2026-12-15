package transfer_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	warehouseifacev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
)

// acceptance: TRANSFER-21
func TestGetTransferRequestsSummary_HonorsListFilters(t *testing.T) {
	t.Parallel()
	e := newReqEnv(t)
	p := e.product(t, "Paracetamol 500 mg")
	other := seedWarehouse(t, e.db, "BKS", "Cabang Bekasi")
	a := e.request(t, e.owner(), e.from, e.to, p, 1)
	e.request(t, e.owner(), e.to, other, p, 1)
	_, err := e.reject(e.owner(), a.Id, "x")
	require.NoError(t, err)
	hourAgo := time.Now().Add(-time.Hour).Unix()
	// The period window: everything was made within the hour.
	_, n := e.list(t, e.owner(), &warehouseifacev1.ListTransferRequestsRequest{AllWarehouses: true, FromUnix: hourAgo})
	require.EqualValues(t, 2, n)
	_, n = e.list(t, e.owner(), &warehouseifacev1.ListTransferRequestsRequest{AllWarehouses: true, ToUnix: hourAgo})
	require.EqualValues(t, 0, n)

	for _, f := range []struct {
		wh    string
		all   bool
		query string
		from  int64
		to    int64
	}{{"", true, "", 0, 0}, {e.from, false, "", 0, 0}, {other, false, "", 0, 0}, {e.to, false, "", 0, 0}, {"", true, a.RequestNo, 0, 0},
		{"", true, "nothing-matches", 0, 0}, {"", true, "", hourAgo, 0}, {"", true, "", 0, hourAgo}} {
		_, total := e.list(t, e.owner(), &warehouseifacev1.ListTransferRequestsRequest{WarehouseId: f.wh, AllWarehouses: f.all, Query: f.query, FromUnix: f.from, ToUnix: f.to})
		s := e.summary(t, e.owner(), &warehouseifacev1.GetTransferRequestsSummaryRequest{WarehouseId: f.wh, AllWarehouses: f.all, Query: f.query, FromUnix: f.from, ToUnix: f.to})
		require.Equal(t, total, s.Total, "%+v", f)
		require.Equal(t, s.Total, s.Requested+s.Approved+s.Rejected+s.Cancelled)
		_, waiting := e.list(t, e.owner(), &warehouseifacev1.ListTransferRequestsRequest{WarehouseId: f.wh, AllWarehouses: f.all, Query: f.query, FromUnix: f.from, ToUnix: f.to, AwaitingMyApproval: true})
		require.Equal(t, waiting, s.AwaitingMyApproval, "%+v", f)
	}
}
