package finance_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

// acceptance: FIN-13
func TestListReconciliations_HistoryNewestFirst(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	clock := time.Now()
	e.svc.SetClock(func() time.Time { return clock })
	bca := e.bank(t, "BCA", 100_000)

	_, err := e.svc.ReconcileAccount(e.ctx, connect.NewRequest(&pb.ReconcileAccountRequest{
		AccountId: bca.Id, ActualBalance: 100_000}))
	require.NoError(t, err)
	clock = clock.Add(time.Second)
	_, err = e.svc.ReconcileAccount(e.ctx, connect.NewRequest(&pb.ReconcileAccountRequest{
		AccountId: bca.Id, ActualBalance: 95_000, Note: "biaya admin", RecordOnly: true}))
	require.NoError(t, err)

	resp, err := e.svc.ListReconciliations(e.ctx, connect.NewRequest(&pb.ListReconciliationsRequest{AccountId: bca.Id}))
	require.NoError(t, err)
	require.Equal(t, int32(2), resp.Msg.Total)
	newest := resp.Msg.Reconciliations[0]
	require.Equal(t, int64(-5_000), newest.Difference)
	require.False(t, newest.Booked)
	require.Equal(t, "biaya admin", newest.Note)
	require.Zero(t, resp.Msg.Reconciliations[1].Difference)

	_, err = e.svc.ListReconciliations(e.ctx, connect.NewRequest(&pb.ListReconciliationsRequest{}))
	requireToken(t, err, connect.CodeNotFound, "finance.account_not_found")
}
