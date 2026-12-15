package transfer_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	warehouseifacev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
)

func (e *reqEnv) list(t *testing.T, ctx context.Context, m *warehouseifacev1.ListTransferRequestsRequest) ([]*warehouseifacev1.TransferRequest, int32) {
	t.Helper()
	res, err := e.svc.ListTransferRequests(ctx, connect.NewRequest(m))
	require.NoError(t, err)
	return res.Msg.Requests, res.Msg.Total
}

func (e *reqEnv) summary(t *testing.T, ctx context.Context, m *warehouseifacev1.GetTransferRequestsSummaryRequest) *warehouseifacev1.GetTransferRequestsSummaryResponse {
	t.Helper()
	res, err := e.svc.GetTransferRequestsSummary(ctx, connect.NewRequest(m))
	require.NoError(t, err)
	return res.Msg
}

// acceptance: TRANSFER-21
func TestListTransferRequests_WhoSeesWhatAndPerluPersetujuan(t *testing.T) {
	t.Parallel()
	e := newReqEnv(t)
	p := e.product(t, "Paracetamol 500 mg")
	e.lot(t, p, "P1", inDays(100), 100, e.from)
	other := seedWarehouse(t, e.db, "BKS", "Cabang Bekasi")

	_, srcCashier := e.staff(t, cashier, e.from)
	_, dstCashier := e.staff(t, cashier, e.to)
	_, bekasi := e.staff(t, cashier, other)

	// MAIN -> TOKO: waiting, approved, rejected, cancelled. TOKO -> BKS: waiting.
	waiting := e.request(t, dstCashier, e.from, e.to, p, 1)
	approved := e.request(t, dstCashier, e.from, e.to, p, 1)
	_, err := e.approve(srcCashier, approved.Id)
	require.NoError(t, err)
	rejected := e.request(t, dstCashier, e.from, e.to, p, 1)
	_, err = e.reject(srcCashier, rejected.Id, "nanti")
	require.NoError(t, err)
	cancelled := e.request(t, dstCashier, e.from, e.to, p, 1)
	_, err = e.cancel(dstCashier, cancelled.Id)
	require.NoError(t, err)
	toBekasi := e.request(t, bekasi, e.to, other, p, 1)

	all := &warehouseifacev1.ListTransferRequestsRequest{AllWarehouses: true}
	allSum := &warehouseifacev1.GetTransferRequestsSummaryRequest{AllWarehouses: true}

	// Owner: everything, newest first; waits on two.
	rows, total := e.list(t, e.owner(), all)
	require.EqualValues(t, 5, total)
	require.Equal(t, toBekasi.Id, rows[0].Id)
	require.EqualValues(t, 1, rows[0].LineCount)
	require.Nil(t, rows[0].Lines, "the list carries no lines")
	s := e.summary(t, e.owner(), allSum)
	require.EqualValues(t, 2, s.Requested)
	require.EqualValues(t, 1, s.Approved)
	require.EqualValues(t, 1, s.Rejected)
	require.EqualValues(t, 1, s.Cancelled)
	require.EqualValues(t, 5, s.Total)
	require.EqualValues(t, 2, s.AwaitingMyApproval)

	// Source cashier (MAIN): the four MAIN -> TOKO requests; one waits on them.
	_, total = e.list(t, srcCashier, all)
	require.EqualValues(t, 4, total)
	mine, n := e.list(t, srcCashier, &warehouseifacev1.ListTransferRequestsRequest{AllWarehouses: true, AwaitingMyApproval: true})
	require.EqualValues(t, 1, n)
	require.Equal(t, waiting.Id, mine[0].Id)
	require.True(t, mine[0].CanApprove)
	require.EqualValues(t, 1, e.summary(t, srcCashier, allSum).AwaitingMyApproval)

	// Target cashier (TOKO): all five touch TOKO; the TOKO -> BKS one is theirs to decide.
	_, total = e.list(t, dstCashier, all)
	require.EqualValues(t, 5, total)
	s = e.summary(t, dstCashier, allSum)
	require.EqualValues(t, 1, s.AwaitingMyApproval)

	// Bekasi cashier: only the request touching Bekasi, nothing to approve.
	rows, total = e.list(t, bekasi, all)
	require.EqualValues(t, 1, total)
	require.Equal(t, toBekasi.Id, rows[0].Id)
	require.False(t, rows[0].CanApprove)
	require.EqualValues(t, 0, e.summary(t, bekasi, allSum).AwaitingMyApproval)

	// Status filter, warehouse filter, search: list total = summary figures.
	_, total = e.list(t, e.owner(), &warehouseifacev1.ListTransferRequestsRequest{
		AllWarehouses: true, Status: statusApproved,
	})
	require.EqualValues(t, 1, total)
	_, total = e.list(t, e.owner(), &warehouseifacev1.ListTransferRequestsRequest{WarehouseId: other})
	require.EqualValues(t, 1, total)
	require.EqualValues(t, 1, e.summary(t, e.owner(), &warehouseifacev1.GetTransferRequestsSummaryRequest{WarehouseId: other}).Total)
	rows, total = e.list(t, e.owner(), &warehouseifacev1.ListTransferRequestsRequest{AllWarehouses: true, Query: approved.RequestNo})
	require.EqualValues(t, 1, total)
	require.Equal(t, statusApproved, rows[0].Status)
	require.NotEmpty(t, rows[0].TransferNo)
	require.EqualValues(t, 1, e.summary(t, e.owner(), &warehouseifacev1.GetTransferRequestsSummaryRequest{AllWarehouses: true, Query: approved.RequestNo}).Total)

	// No warehouse given = the caller's active one (MAIN for the source cashier).
	_, total = e.list(t, srcCashier, &warehouseifacev1.ListTransferRequestsRequest{})
	require.EqualValues(t, 4, total)
}
