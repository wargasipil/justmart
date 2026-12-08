package finance_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

func TestSearchAccounts(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.bank(t, "BCA Toko", 0)
	e.cash(t, "Kas", 0)
	old := e.bank(t, "BCA Lama", 0)
	_, err := e.svc.ArchiveAccount(e.ctx, connect.NewRequest(&pb.ArchiveAccountRequest{Id: old.Id}))
	require.NoError(t, err)

	resp, err := e.svc.SearchAccounts(e.ctx, connect.NewRequest(&pb.SearchAccountsRequest{Query: "bca"}))
	require.NoError(t, err)
	require.Len(t, resp.Msg.Accounts, 1, "archived accounts are not offered")
	require.Equal(t, "BCA Toko", resp.Msg.Accounts[0].Name)

	resp, err = e.svc.SearchAccounts(e.ctx, connect.NewRequest(&pb.SearchAccountsRequest{Query: "bca", IncludeArchived: true}))
	require.NoError(t, err)
	require.Len(t, resp.Msg.Accounts, 2)
}
