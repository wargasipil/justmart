package finance_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

func TestGetAccount_WithWarehouseUse(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas", 0)
	require.Equal(t, int32(0), e.get(t, kas.Id).WarehouseUseCount)
	_, err := e.svc.SetWarehouseAccounts(e.ctx, connect.NewRequest(&pb.SetWarehouseAccountsRequest{
		WarehouseId: e.defaultWarehouse(t), CashAccountId: kas.Id, NonCashAccountId: kas.Id}))
	require.NoError(t, err)
	require.Equal(t, int32(1), e.get(t, kas.Id).WarehouseUseCount, "one warehouse, counted once")

	_, err = e.svc.GetAccount(e.ctx, connect.NewRequest(&pb.GetAccountRequest{Id: "00000000-0000-0000-0000-000000000999"}))
	requireToken(t, err, connect.CodeNotFound, "finance.account_not_found")
}
