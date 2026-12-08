package finance_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

func TestListAccounts_FiltersAndPages(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.bank(t, "BCA Toko", 0)
	e.cash(t, "Kas Depan", 0)
	e.create(t, &pb.CreateAccountRequest{Type: pb.AccountType_ACCOUNT_TYPE_EWALLET, Name: "QRIS", AccountNumber: "Q1"})
	e.cash(t, "Kas Gudang", 0)

	all, err := e.svc.ListAccounts(e.ctx, connect.NewRequest(&pb.ListAccountsRequest{}))
	require.NoError(t, err)
	require.Equal(t, int32(4), all.Msg.Total)
	require.Equal(t, pb.AccountType_ACCOUNT_TYPE_CASH, all.Msg.Accounts[0].Type, "cash boxes first")

	page, err := e.svc.ListAccounts(e.ctx, connect.NewRequest(&pb.ListAccountsRequest{Limit: 2, Offset: 2}))
	require.NoError(t, err)
	require.Equal(t, int32(4), page.Msg.Total)
	require.Len(t, page.Msg.Accounts, 2)

	cash, err := e.svc.ListAccounts(e.ctx, connect.NewRequest(&pb.ListAccountsRequest{Type: pb.AccountType_ACCOUNT_TYPE_CASH}))
	require.NoError(t, err)
	require.Equal(t, int32(2), cash.Msg.Total)

	q, err := e.svc.ListAccounts(e.ctx, connect.NewRequest(&pb.ListAccountsRequest{Query: "bca"}))
	require.NoError(t, err)
	require.Equal(t, int32(1), q.Msg.Total)
	require.Equal(t, "BCA Toko", q.Msg.Accounts[0].Name)
}
