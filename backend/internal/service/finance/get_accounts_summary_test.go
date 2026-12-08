package finance_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

func TestGetAccountsSummary_Totals(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas", 10_000)
	bca := e.bank(t, "BCA", 50_000)
	e.create(t, &pb.CreateAccountRequest{Type: pb.AccountType_ACCOUNT_TYPE_EWALLET, Name: "QRIS", AccountNumber: "Q", OpeningBalance: 7_000})
	_, err := e.svc.TransferFunds(e.ctx, connect.NewRequest(&pb.TransferFundsRequest{FromAccountId: kas.Id, ToAccountId: bca.Id, Amount: 15_000}))
	require.NoError(t, err)

	resp, err := e.svc.GetAccountsSummary(e.ctx, connect.NewRequest(&pb.GetAccountsSummaryRequest{}))
	require.NoError(t, err)
	s := resp.Msg
	require.Equal(t, int64(67_000), s.TotalBalance)
	require.Equal(t, int32(3), s.AccountCount)
	require.Equal(t, int32(1), s.BelowZeroCount)
	require.Equal(t, int64(-5_000), s.CashBalance)
	require.Equal(t, int64(65_000), s.BankBalance)
	require.Equal(t, int64(7_000), s.EwalletBalance)
}

// The tiles must describe exactly the listed set, for every filter.
func TestGetAccountsSummary_HonorsListFilters(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.cash(t, "Kas Depan", 1_000)
	e.cash(t, "Kas Gudang", 2_000)
	e.bank(t, "BCA", 4_000)
	old := e.cash(t, "Kas Lama", 0)
	_, err := e.svc.ArchiveAccount(e.ctx, connect.NewRequest(&pb.ArchiveAccountRequest{Id: old.Id}))
	require.NoError(t, err)

	filters := []*pb.ListAccountsRequest{
		{},
		{Query: "kas"},
		{Type: pb.AccountType_ACCOUNT_TYPE_BANK},
		{IncludeArchived: true},
		{Query: "kas", IncludeArchived: true, Type: pb.AccountType_ACCOUNT_TYPE_CASH},
	}
	for _, f := range filters {
		list, err := e.svc.ListAccounts(e.ctx, connect.NewRequest(&pb.ListAccountsRequest{
			Query: f.Query, Type: f.Type, IncludeArchived: f.IncludeArchived, Limit: 1000}))
		require.NoError(t, err)
		var sum int64
		for _, a := range list.Msg.Accounts {
			sum += a.Balance
		}
		sumResp, err := e.svc.GetAccountsSummary(e.ctx, connect.NewRequest(&pb.GetAccountsSummaryRequest{
			Query: f.Query, Type: f.Type, IncludeArchived: f.IncludeArchived}))
		require.NoError(t, err)
		require.Equal(t, list.Msg.Total, sumResp.Msg.AccountCount, "count for %+v", f)
		require.Equal(t, sum, sumResp.Msg.TotalBalance, "balance for %+v", f)
	}
}
