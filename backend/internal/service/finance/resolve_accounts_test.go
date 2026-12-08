package finance_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

func TestResolveAccounts(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas", 0)
	old := e.cash(t, "Lama", 0)
	_, err := e.svc.ArchiveAccount(e.ctx, connect.NewRequest(&pb.ArchiveAccountRequest{Id: old.Id}))
	require.NoError(t, err)

	resp, err := e.svc.ResolveAccounts(e.ctx, connect.NewRequest(&pb.ResolveAccountsRequest{Ids: []string{kas.Id, old.Id, kas.Id, ""}}))
	require.NoError(t, err)
	require.Len(t, resp.Msg.Accounts, 2, "deduped, archived included")

	empty, err := e.svc.ResolveAccounts(e.ctx, connect.NewRequest(&pb.ResolveAccountsRequest{}))
	require.NoError(t, err)
	require.Empty(t, empty.Msg.Accounts)
}
