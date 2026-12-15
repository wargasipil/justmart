package finance_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

func TestListAccountEntries_NewestFirstAndFilters(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.create(t, &pb.CreateAccountRequest{Type: pb.AccountType_ACCOUNT_TYPE_CASH, Name: "Kas", OpeningBalance: 1_000, OpeningOn: daysAgo(5)})
	bca := e.bank(t, "BCA", 0)
	for _, req := range []*pb.RecordCapitalRequest{
		{AccountId: kas.Id, Direction: pb.CapitalDirection_CAPITAL_DIRECTION_IN, Amount: 100, OccurredOn: daysAgo(3)},
		{AccountId: kas.Id, Direction: pb.CapitalDirection_CAPITAL_DIRECTION_OUT, Amount: 50, OccurredOn: daysAgo(1)},
	} {
		_, err := e.svc.RecordCapital(e.ctx, connect.NewRequest(req))
		require.NoError(t, err)
	}
	_, err := e.svc.TransferFunds(e.ctx, connect.NewRequest(&pb.TransferFundsRequest{FromAccountId: kas.Id, ToAccountId: bca.Id, Amount: 25}))
	require.NoError(t, err)

	es := e.entries(t, kas.Id)
	require.Len(t, es, 4)
	require.Equal(t, []int64{4, 3, 2, 1}, []int64{es[0].Seq, es[1].Seq, es[2].Seq, es[3].Seq})
	require.Equal(t, int64(1_025), es[0].BalanceAfter)

	capOnly, err := e.svc.ListAccountEntries(e.ctx, connect.NewRequest(&pb.ListAccountEntriesRequest{
		AccountId: kas.Id, Kinds: []pb.EntryKind{pb.EntryKind_ENTRY_KIND_CAPITAL}}))
	require.NoError(t, err)
	require.Equal(t, int32(2), capOnly.Msg.Total)

	window, err := e.svc.ListAccountEntries(e.ctx, connect.NewRequest(&pb.ListAccountEntriesRequest{
		AccountId: kas.Id, FromUnix: daysAgo(4), ToUnix: daysAgo(0)}))
	require.NoError(t, err)
	require.Equal(t, int32(2), window.Msg.Total, "the two capital rows between 4 days ago and today")

	_, err = e.svc.ListAccountEntries(e.ctx, connect.NewRequest(&pb.ListAccountEntriesRequest{AccountId: "00000000-0000-0000-0000-000000000999"}))
	requireToken(t, err, connect.CodeNotFound, "finance.account_not_found")
}

// acceptance: FIN-29
func TestListAccountEntries_DateOrderWithRunningBalance(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.create(t, &pb.CreateAccountRequest{Type: pb.AccountType_ACCOUNT_TYPE_CASH, Name: "Kas", OpeningBalance: 1_000, OpeningOn: daysAgo(5)})
	// Booked today, then a capital dated 3 days back is booked after it.
	for _, req := range []*pb.RecordCapitalRequest{
		{AccountId: kas.Id, Direction: pb.CapitalDirection_CAPITAL_DIRECTION_IN, Amount: 100},
		{AccountId: kas.Id, Direction: pb.CapitalDirection_CAPITAL_DIRECTION_IN, Amount: 50, OccurredOn: daysAgo(3)},
	} {
		_, err := e.svc.RecordCapital(e.ctx, connect.NewRequest(req))
		require.NoError(t, err)
	}

	es := e.statement(t, kas.Id)
	require.Len(t, es, 3)
	require.Equal(t, []int64{100, 50, 1_000}, []int64{es[0].Amount, es[1].Amount, es[2].Amount}, "newest by date first, not by posting")
	require.Equal(t, []int64{1_150, 1_050, 1_000}, []int64{es[0].BalanceAfter, es[1].BalanceAfter, es[2].BalanceAfter}, "running balance in date order")
	e.requireBalanced(t, kas.Id)

	// A later page carries the same running balance.
	page, err := e.svc.ListAccountEntries(e.ctx, connect.NewRequest(&pb.ListAccountEntriesRequest{AccountId: kas.Id, Limit: 1, Offset: 1}))
	require.NoError(t, err)
	require.Len(t, page.Msg.Entries, 1)
	require.Equal(t, int64(1_050), page.Msg.Entries[0].BalanceAfter)
}
