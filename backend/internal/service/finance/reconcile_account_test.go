package finance_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

func TestReconcileAccount_BooksMatch(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas", 75_000)
	resp, err := e.svc.ReconcileAccount(e.ctx, connect.NewRequest(&pb.ReconcileAccountRequest{AccountId: kas.Id, ActualBalance: 75_000}))
	require.NoError(t, err)
	require.Zero(t, resp.Msg.Difference)
	require.Nil(t, resp.Msg.Entry)
	require.NotZero(t, resp.Msg.Account.ReconciledAt)
	require.Len(t, e.entries(t, kas.Id), 1, "no adjustment when the books match")
}

func TestReconcileAccount_DifferencePostsAdjustment(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas", 75_000)

	_, err := e.svc.ReconcileAccount(e.ctx, connect.NewRequest(&pb.ReconcileAccountRequest{AccountId: kas.Id, ActualBalance: 70_000}))
	requireToken(t, err, connect.CodeInvalidArgument, "finance.note_required")

	resp, err := e.svc.ReconcileAccount(e.ctx, connect.NewRequest(&pb.ReconcileAccountRequest{
		AccountId: kas.Id, ActualBalance: 70_000, Note: "uang kembalian salah"}))
	require.NoError(t, err)
	require.Equal(t, int64(-5_000), resp.Msg.Difference)
	require.Equal(t, pb.EntryKind_ENTRY_KIND_ADJUSTMENT, resp.Msg.Entry.Kind)
	require.Equal(t, int64(70_000), resp.Msg.Account.Balance)
	e.requireBalanced(t, kas.Id)
}
