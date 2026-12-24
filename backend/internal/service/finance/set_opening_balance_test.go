package finance_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

// SetOpeningBalance (v2.0.3): "Saldo awal" on an account that already exists.

func (e *env) setOpening(t *testing.T, req *pb.SetOpeningBalanceRequest) *pb.SetOpeningBalanceResponse {
	t.Helper()
	resp, err := e.svc.SetOpeningBalance(e.ctx, connect.NewRequest(req))
	require.NoError(t, err)
	return resp.Msg
}

func (e *env) capitalIn(t *testing.T, accountID string, amount, on int64) *pb.AccountEntry {
	t.Helper()
	resp, err := e.svc.RecordCapital(e.ctx, connect.NewRequest(&pb.RecordCapitalRequest{
		AccountId: accountID, Direction: pb.CapitalDirection_CAPITAL_DIRECTION_IN, Amount: amount, OccurredOn: on, Note: "modal",
	}))
	require.NoError(t, err)
	return resp.Msg.Entry
}

// The v2.0.1 "Kas <gudang>" case: an account opened at 0 that already took
// money gets its opening balance; it lands at the opening moment, before
// that money, and every running balance after it moves up by it.
// acceptance: FIN-56
func TestSetOpeningBalance_ZeroAccountGetsItsOpening(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	acc := e.cash(t, "Kas Gudang Utama", 0)
	opening := e.entries(t, acc.Id)[0]
	capital := e.capitalIn(t, acc.Id, 20_000, 0)

	out := e.setOpening(t, &pb.SetOpeningBalanceRequest{AccountId: acc.Id, OpeningBalance: 500_000, Note: "isi laci"})
	require.Len(t, out.Entries, 1, "a 0 opening is not reversed, only the new one is posted")
	require.Equal(t, pb.EntryKind_ENTRY_KIND_OPENING_BALANCE, out.Entries[0].Kind)
	require.Equal(t, int64(500_000), out.Entries[0].Amount)
	require.Equal(t, opening.OccurredAt, out.Entries[0].OccurredAt, "opening_on 0 keeps the opening moment")
	require.Equal(t, int64(520_000), out.Account.Balance)

	// Statement by date: the capital row's running balance includes the opening.
	for _, row := range e.statement(t, acc.Id) {
		if row.Id == capital.Id {
			require.Equal(t, int64(520_000), row.BalanceAfter)
		}
	}
	e.requireBalanced(t, acc.Id)
}

// A correction to another day reverses the opening in force on its own day
// and posts the new one on the new day: the balance on every day between
// reads as if the account had opened with the new figure.
// acceptance: FIN-57
func TestSetOpeningBalance_CorrectionMovesTheDay(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	acc := e.create(t, &pb.CreateAccountRequest{Type: pb.AccountType_ACCOUNT_TYPE_CASH, Name: "Kas", OpeningBalance: 100_000, OpeningOn: daysAgo(10)})
	capital := e.capitalIn(t, acc.Id, 50_000, daysAgo(5))

	out := e.setOpening(t, &pb.SetOpeningBalanceRequest{AccountId: acc.Id, OpeningBalance: 300_000, OpeningOn: daysAgo(12)})
	require.Len(t, out.Entries, 2)
	require.Equal(t, int64(-100_000), out.Entries[0].Amount)
	require.Equal(t, daysAgo(10), out.Entries[0].OccurredAt, "the reversal sits on the old opening's day")
	require.NotEmpty(t, out.Entries[0].ReversalOfId)
	require.Equal(t, int64(300_000), out.Entries[1].Amount)
	require.Equal(t, daysAgo(12), out.Entries[1].OccurredAt)
	require.Equal(t, int64(350_000), out.Account.Balance)

	for _, row := range e.statement(t, acc.Id) {
		if row.Id == capital.Id {
			require.Equal(t, int64(350_000), row.BalanceAfter, "running balance after the opening day")
		}
	}

	// A second correction undoes only the opening now in force.
	out = e.setOpening(t, &pb.SetOpeningBalanceRequest{AccountId: acc.Id, OpeningBalance: 250_000})
	require.Len(t, out.Entries, 2)
	require.Equal(t, int64(-300_000), out.Entries[0].Amount)
	require.Equal(t, daysAgo(12), out.Entries[1].OccurredAt, "opening_on 0 keeps the current day")
	require.Equal(t, int64(300_000), out.Account.Balance)

	// Money in counts only the opening in force (an undone pair cancels out).
	resp, err := e.svc.ListAccountEntries(e.ctx, connect.NewRequest(&pb.ListAccountEntriesRequest{AccountId: acc.Id, Limit: 100}))
	require.NoError(t, err)
	require.Equal(t, int64(250_000+50_000), resp.Msg.SumIn)
	e.requireBalanced(t, acc.Id)
}

// The same day as the current opening keeps its exact moment, so the
// opening stays ahead of that day's money.
func TestSetOpeningBalance_SameDayKeepsTheMoment(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	acc := e.cash(t, "Laci", 0)
	opening := e.entries(t, acc.Id)[0]
	out := e.setOpening(t, &pb.SetOpeningBalanceRequest{AccountId: acc.Id, OpeningBalance: 75_000, OpeningOn: daysAgo(0)})
	require.Equal(t, opening.OccurredAt, out.Entries[0].OccurredAt)

	// Nothing to change: no entry.
	out = e.setOpening(t, &pb.SetOpeningBalanceRequest{AccountId: acc.Id, OpeningBalance: 75_000})
	require.Empty(t, out.Entries)
	require.Equal(t, int64(75_000), out.Account.Balance)
}

// acceptance: FIN-58
func TestSetOpeningBalance_Refusals(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	acc := e.create(t, &pb.CreateAccountRequest{Type: pb.AccountType_ACCOUNT_TYPE_CASH, Name: "Kas", OpeningOn: daysAgo(10)})
	e.capitalIn(t, acc.Id, 10_000, daysAgo(5))
	future := time.Now().Add(48 * time.Hour).Unix()

	cases := []struct {
		name  string
		req   *pb.SetOpeningBalanceRequest
		code  connect.Code
		token string
	}{
		{"negative", &pb.SetOpeningBalanceRequest{AccountId: acc.Id, OpeningBalance: -1}, connect.CodeInvalidArgument, "finance.opening_negative"},
		{"future", &pb.SetOpeningBalanceRequest{AccountId: acc.Id, OpeningBalance: 1, OpeningOn: future}, connect.CodeInvalidArgument, "finance.date_in_future"},
		{"after the first movement", &pb.SetOpeningBalanceRequest{AccountId: acc.Id, OpeningBalance: 1, OpeningOn: daysAgo(3)}, connect.CodeInvalidArgument, "finance.opening_after_entries"},
		{"unknown account", &pb.SetOpeningBalanceRequest{AccountId: "00000000-0000-0000-0000-00000000dead", OpeningBalance: 1}, connect.CodeNotFound, "finance.account_not_found"},
	}
	for _, c := range cases {
		_, err := e.svc.SetOpeningBalance(e.ctx, connect.NewRequest(c.req))
		requireToken(t, err, c.code, c.token)
	}

	// Tutup buku: the opening day (10 days ago) is inside the closed period.
	e.closeThrough(t, 7)
	_, err := e.svc.SetOpeningBalance(e.ctx, connect.NewRequest(&pb.SetOpeningBalanceRequest{AccountId: acc.Id, OpeningBalance: 5_000}))
	requireToken(t, err, connect.CodeFailedPrecondition, "finance.period_closed")
	require.Equal(t, int64(10_000), e.get(t, acc.Id).Balance, "nothing posted")

	// An archived account.
	empty := e.cash(t, "Kosong", 0)
	_, err = e.svc.ArchiveAccount(e.ctx, connect.NewRequest(&pb.ArchiveAccountRequest{Id: empty.Id}))
	require.NoError(t, err)
	_, err = e.svc.SetOpeningBalance(e.ctx, connect.NewRequest(&pb.SetOpeningBalanceRequest{AccountId: empty.Id, OpeningBalance: 5_000}))
	requireToken(t, err, connect.CodeFailedPrecondition, "finance.account_archived")
}
