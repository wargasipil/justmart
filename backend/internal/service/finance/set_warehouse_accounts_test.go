package finance_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

func TestSetWarehouseAccounts_SetAndClear(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	wh := e.defaultWarehouse(t)
	kas := e.cash(t, "Kas", 0)
	qris := e.create(t, &pb.CreateAccountRequest{Type: pb.AccountType_ACCOUNT_TYPE_EWALLET, Name: "QRIS", AccountNumber: "Q"})

	resp, err := e.svc.SetWarehouseAccounts(e.ctx, connect.NewRequest(&pb.SetWarehouseAccountsRequest{
		WarehouseId: wh, CashAccountId: kas.Id, NonCashAccountId: qris.Id}))
	require.NoError(t, err)
	require.Equal(t, kas.Id, resp.Msg.Warehouse.CashAccountId)
	require.Equal(t, qris.Id, resp.Msg.Warehouse.NonCashAccountId)

	resp, err = e.svc.SetWarehouseAccounts(e.ctx, connect.NewRequest(&pb.SetWarehouseAccountsRequest{WarehouseId: wh, CashAccountId: kas.Id}))
	require.NoError(t, err)
	require.Empty(t, resp.Msg.Warehouse.NonCashAccountId, `"" clears`)
}

func TestSetWarehouseAccounts_Rejections(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	wh := e.defaultWarehouse(t)
	old := e.cash(t, "Lama", 0)
	_, err := e.svc.ArchiveAccount(e.ctx, connect.NewRequest(&pb.ArchiveAccountRequest{Id: old.Id}))
	require.NoError(t, err)

	_, err = e.svc.SetWarehouseAccounts(e.ctx, connect.NewRequest(&pb.SetWarehouseAccountsRequest{WarehouseId: wh, CashAccountId: old.Id}))
	requireToken(t, err, connect.CodeFailedPrecondition, "finance.account_archived")
	_, err = e.svc.SetWarehouseAccounts(e.ctx, connect.NewRequest(&pb.SetWarehouseAccountsRequest{
		WarehouseId: wh, CashAccountId: "00000000-0000-0000-0000-000000000999"}))
	requireToken(t, err, connect.CodeNotFound, "finance.account_not_found")
	_, err = e.svc.SetWarehouseAccounts(e.ctx, connect.NewRequest(&pb.SetWarehouseAccountsRequest{WarehouseId: "00000000-0000-0000-0000-000000000999"}))
	requireToken(t, err, connect.CodeNotFound, "finance.warehouse_not_found")
}
