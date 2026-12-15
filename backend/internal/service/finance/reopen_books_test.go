package finance_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

// acceptance: FIN-17
func TestReopenBooks_ReasonRequiredAndLogged(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas", 0)
	closed := e.closeThrough(t, 3)

	_, err := e.svc.ReopenBooks(e.ctx, connect.NewRequest(&pb.ReopenBooksRequest{}))
	requireToken(t, err, connect.CodeInvalidArgument, "finance.reason_required")
	_, err = e.svc.ReopenBooks(e.ctx, connect.NewRequest(&pb.ReopenBooksRequest{Reason: "x", ClosedThrough: closed}))
	requireToken(t, err, connect.CodeInvalidArgument, "finance.close_date_invalid")

	back := time.Unix(daysAgo(10), 0).Format("2006-01-02")
	resp, err := e.svc.ReopenBooks(e.ctx, connect.NewRequest(&pb.ReopenBooksRequest{Reason: "nota listrik terlewat", ClosedThrough: back}))
	require.NoError(t, err)
	c := resp.Msg.Closing
	require.True(t, c.Reopen)
	require.Equal(t, back, c.ClosedThrough)
	require.Equal(t, closed, c.PreviousClosedThrough)
	require.Equal(t, "nota listrik terlewat", c.Reason)
	require.Equal(t, e.ownerID, c.ActorId)

	// The reopened days take hand postings again.
	_, err = e.svc.RecordExpense(e.ctx, connect.NewRequest(&pb.RecordExpenseRequest{
		AccountId: kas.Id, Amount: 1, CategoryId: e.expenseCat(t), OccurredOn: daysAgo(5)}))
	require.NoError(t, err)

	// Fully open, then nothing left to reopen.
	_, err = e.svc.ReopenBooks(e.ctx, connect.NewRequest(&pb.ReopenBooksRequest{Reason: "semua"}))
	require.NoError(t, err)
	_, err = e.svc.ReopenBooks(e.ctx, connect.NewRequest(&pb.ReopenBooksRequest{Reason: "lagi"}))
	requireToken(t, err, connect.CodeFailedPrecondition, "finance.books_not_closed")
}
