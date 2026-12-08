package finance_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

func TestArchiveAccount_OnlyAtZeroAndUnused(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	acc := e.cash(t, "Kas lama", 10_000)

	_, err := e.svc.ArchiveAccount(e.ctx, connect.NewRequest(&pb.ArchiveAccountRequest{Id: acc.Id}))
	requireToken(t, err, connect.CodeFailedPrecondition, "finance.balance_not_zero")

	// Empty it, then a warehouse still sending its takings there blocks it.
	other := e.cash(t, "Kas baru", 0)
	_, err = e.svc.TransferFunds(e.ctx, connect.NewRequest(&pb.TransferFundsRequest{FromAccountId: acc.Id, ToAccountId: other.Id, Amount: 10_000}))
	require.NoError(t, err)
	wh := e.defaultWarehouse(t)
	_, err = e.svc.SetWarehouseAccounts(e.ctx, connect.NewRequest(&pb.SetWarehouseAccountsRequest{WarehouseId: wh, CashAccountId: acc.Id}))
	require.NoError(t, err)
	_, err = e.svc.ArchiveAccount(e.ctx, connect.NewRequest(&pb.ArchiveAccountRequest{Id: acc.Id}))
	requireToken(t, err, connect.CodeFailedPrecondition, "finance.account_in_use")

	_, err = e.svc.SetWarehouseAccounts(e.ctx, connect.NewRequest(&pb.SetWarehouseAccountsRequest{WarehouseId: wh}))
	require.NoError(t, err)
	resp, err := e.svc.ArchiveAccount(e.ctx, connect.NewRequest(&pb.ArchiveAccountRequest{Id: acc.Id}))
	require.NoError(t, err)
	require.Equal(t, pb.AccountStatus_ACCOUNT_STATUS_ARCHIVED, resp.Msg.Account.Status)

	// Gone from the default list, still listed with include_archived.
	list, err := e.svc.ListAccounts(e.ctx, connect.NewRequest(&pb.ListAccountsRequest{}))
	require.NoError(t, err)
	require.Equal(t, int32(1), list.Msg.Total)
	list, err = e.svc.ListAccounts(e.ctx, connect.NewRequest(&pb.ListAccountsRequest{IncludeArchived: true}))
	require.NoError(t, err)
	require.Equal(t, int32(2), list.Msg.Total)
}
