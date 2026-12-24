package finance_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// acceptance: FIN-46
// A busy account: 1200 movements in the window. The sums cover every row the
// filter matches, not the page (the server caps a page at 1000), and leave a
// cancelled row and its cancellation out.
func TestListAccountEntries_SumsCoverEveryRowNotThePage(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.create(t, &pb.CreateAccountRequest{Type: pb.AccountType_ACCOUNT_TYPE_CASH, Name: "Kas Ramai", OpeningBalance: 5_000, OpeningOn: daysAgo(40)})

	now := time.Now()
	from, to := now.Add(-time.Hour), now.Add(time.Hour)
	var wantIn, wantOut int64
	rows := make([]model.FinancialAccountEntry, 0, 1200)
	for i := 0; i < 1200; i++ {
		amount := int64(i%7+1) * 100
		if i%3 == 0 {
			amount = -amount
			wantOut -= amount
		} else {
			wantIn += amount
		}
		rows = append(rows, model.FinancialAccountEntry{
			AccountID: kas.Id, Seq: int64(100 + i), Kind: "CAPITAL", Amount: amount,
			OccurredAt: now.Add(-30 * time.Minute).Add(time.Duration(i) * time.Millisecond),
		})
	}
	require.NoError(t, e.db.CreateInBatches(rows, 200).Error)

	// A capital booked and then cancelled: neither row counts.
	capEntry, err := e.svc.RecordCapital(e.ctx, connect.NewRequest(&pb.RecordCapitalRequest{
		AccountId: kas.Id, Direction: pb.CapitalDirection_CAPITAL_DIRECTION_IN, Amount: 777,
	}))
	require.NoError(t, err)
	_, err = e.svc.ReverseEntry(e.ctx, connect.NewRequest(&pb.ReverseEntryRequest{EntryId: capEntry.Msg.Entry.Id, Note: "salah ketik"}))
	require.NoError(t, err)

	page, err := e.svc.ListAccountEntries(e.ctx, connect.NewRequest(&pb.ListAccountEntriesRequest{
		AccountId: kas.Id, FromUnix: from.Unix(), ToUnix: to.Unix(), Limit: 5000,
	}))
	require.NoError(t, err)
	require.Equal(t, int32(1202), page.Msg.Total)
	require.Len(t, page.Msg.Entries, 1000, "a page is capped at 1000 rows")
	require.Equal(t, wantIn, page.Msg.SumIn, "money in over all 1200 rows")
	require.Equal(t, wantOut, page.Msg.SumOut, "money out over all 1200 rows, as a positive number")

	// The page alone would have undercounted.
	var pageIn int64
	for _, x := range page.Msg.Entries {
		if x.Amount > 0 && x.ReversalOfId == "" && x.ReversedById == "" {
			pageIn += x.Amount
		}
	}
	require.Less(t, pageIn, wantIn)

	// Every page carries the same sums; a smaller page too.
	one, err := e.svc.ListAccountEntries(e.ctx, connect.NewRequest(&pb.ListAccountEntriesRequest{
		AccountId: kas.Id, FromUnix: from.Unix(), ToUnix: to.Unix(), Limit: 1, Offset: 700,
	}))
	require.NoError(t, err)
	require.Equal(t, wantIn, one.Msg.SumIn)
	require.Equal(t, wantOut, one.Msg.SumOut)

	// The opening 40 days ago is outside the window; without one it counts.
	all, err := e.svc.ListAccountEntries(e.ctx, connect.NewRequest(&pb.ListAccountEntriesRequest{AccountId: kas.Id, Limit: 1}))
	require.NoError(t, err)
	require.Equal(t, wantIn+5_000, all.Msg.SumIn)
	require.Equal(t, wantOut, all.Msg.SumOut)

	// The Jenis filter narrows the sums too.
	opening, err := e.svc.ListAccountEntries(e.ctx, connect.NewRequest(&pb.ListAccountEntriesRequest{
		AccountId: kas.Id, Kinds: []pb.EntryKind{pb.EntryKind_ENTRY_KIND_OPENING_BALANCE}, Limit: 1,
	}))
	require.NoError(t, err)
	require.Equal(t, int64(5_000), opening.Msg.SumIn)
	require.Equal(t, int64(0), opening.Msg.SumOut)
}

// The Oleh filter (card HS1) narrows the sums as it narrows the rows: the
// sums are taken over the same filtered query as the total.
func TestListAccountEntries_SumsHonourTheOlehFilter(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.create(t, &pb.CreateAccountRequest{Type: pb.AccountType_ACCOUNT_TYPE_CASH, Name: "Kas Oleh", OpeningBalance: 1_000, OpeningOn: daysAgo(10)})

	now := time.Now()
	owner := e.ownerID
	rows := []model.FinancialAccountEntry{
		{AccountID: kas.Id, Seq: 100, Kind: "CAPITAL", Amount: 300, OccurredAt: now.Add(-3 * time.Minute), ActorID: &owner},
		{AccountID: kas.Id, Seq: 101, Kind: "CAPITAL", Amount: -120, OccurredAt: now.Add(-2 * time.Minute), ActorID: &owner},
		{AccountID: kas.Id, Seq: 102, Kind: "CAPITAL", Amount: 900, OccurredAt: now.Add(-time.Minute)},
	}
	require.NoError(t, e.db.Create(&rows).Error)

	mine, err := e.svc.ListAccountEntries(e.ctx, connect.NewRequest(&pb.ListAccountEntriesRequest{
		AccountId: kas.Id, FromUnix: now.Add(-time.Hour).Unix(), ToUnix: now.Add(time.Hour).Unix(), ActorId: owner, Limit: 1,
	}))
	require.NoError(t, err)
	require.Equal(t, int32(2), mine.Msg.Total)
	require.Equal(t, int64(300), mine.Msg.SumIn)
	require.Equal(t, int64(120), mine.Msg.SumOut)

	everyone, err := e.svc.ListAccountEntries(e.ctx, connect.NewRequest(&pb.ListAccountEntriesRequest{
		AccountId: kas.Id, FromUnix: now.Add(-time.Hour).Unix(), ToUnix: now.Add(time.Hour).Unix(), Limit: 1,
	}))
	require.NoError(t, err)
	require.Equal(t, int64(1_200), everyone.Msg.SumIn)
	require.Equal(t, int64(120), everyone.Msg.SumOut)
}
