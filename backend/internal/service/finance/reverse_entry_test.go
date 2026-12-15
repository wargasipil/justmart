package finance_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

// acceptance: FIN-5
func TestReverseEntry_ExpenseUndoneBothStay(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas", 100_000)
	orig := e.expense(t, kas.Id, 30_000)

	resp, err := e.svc.ReverseEntry(e.ctx, connect.NewRequest(&pb.ReverseEntryRequest{EntryId: orig.Id, Note: "salah akun"}))
	require.NoError(t, err)
	require.Len(t, resp.Msg.Entries, 1)
	rev := resp.Msg.Entries[0]
	require.Equal(t, pb.EntryKind_ENTRY_KIND_EXPENSE, rev.Kind)
	require.Equal(t, int64(30_000), rev.Amount)
	require.Equal(t, orig.Id, rev.ReversalOfId)
	require.Equal(t, orig.CategoryId, rev.CategoryId)
	require.Equal(t, int64(100_000), e.get(t, kas.Id).Balance)

	es := e.entries(t, kas.Id)
	require.Len(t, es, 3, "opening, the expense and its reversal: nothing deleted")
	require.Equal(t, rev.Id, es[1].ReversedById, "the original names its reversal")
	e.requireBalanced(t, kas.Id)

	// Once only, and a reversal is not itself reversible.
	_, err = e.svc.ReverseEntry(e.ctx, connect.NewRequest(&pb.ReverseEntryRequest{EntryId: orig.Id, Note: "lagi"}))
	requireToken(t, err, connect.CodeFailedPrecondition, "finance.entry_already_reversed")
	_, err = e.svc.ReverseEntry(e.ctx, connect.NewRequest(&pb.ReverseEntryRequest{EntryId: rev.Id, Note: "lagi"}))
	requireToken(t, err, connect.CodeFailedPrecondition, "finance.entry_not_reversible")
}

// acceptance: FIN-6
func TestReverseEntry_TransferUndoneWholeWithFee(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas", 100_000)
	bca := e.bank(t, "BCA", 0)
	tr, err := e.svc.TransferFunds(e.ctx, connect.NewRequest(&pb.TransferFundsRequest{
		FromAccountId: kas.Id, ToAccountId: bca.Id, Amount: 50_000, Fee: 6_500}))
	require.NoError(t, err)

	resp, err := e.svc.ReverseEntry(e.ctx, connect.NewRequest(&pb.ReverseEntryRequest{EntryId: tr.Msg.ToEntry.Id, Note: "batal setor"}))
	require.NoError(t, err)
	require.Len(t, resp.Msg.Entries, 3, "both legs and the fee")
	require.Equal(t, int64(100_000), e.get(t, kas.Id).Balance)
	require.Equal(t, int64(0), e.get(t, bca.Id).Balance)
	e.requireBalanced(t, kas.Id)
	e.requireBalanced(t, bca.Id)
}

func TestReverseEntry_Refusals(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas", 100_000)
	opening := e.entries(t, kas.Id)[0]
	exp := e.expense(t, kas.Id, 1_000)

	_, err := e.svc.ReverseEntry(e.ctx, connect.NewRequest(&pb.ReverseEntryRequest{EntryId: opening.Id, Note: "x"}))
	requireToken(t, err, connect.CodeFailedPrecondition, "finance.entry_not_reversible")
	_, err = e.svc.ReverseEntry(e.ctx, connect.NewRequest(&pb.ReverseEntryRequest{EntryId: exp.Id}))
	requireToken(t, err, connect.CodeInvalidArgument, "finance.note_required")
	_, err = e.svc.ReverseEntry(e.ctx, connect.NewRequest(&pb.ReverseEntryRequest{EntryId: "00000000-0000-4000-8000-000000000999", Note: "x"}))
	requireToken(t, err, connect.CodeNotFound, "finance.entry_not_found")
}
