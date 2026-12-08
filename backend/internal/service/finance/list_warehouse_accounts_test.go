package finance_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

func TestListWarehouseAccounts(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	resp, err := e.svc.ListWarehouseAccounts(e.ctx, connect.NewRequest(&pb.ListWarehouseAccountsRequest{}))
	require.NoError(t, err)
	require.GreaterOrEqual(t, resp.Msg.Total, int32(1))
	var main *pb.WarehouseAccounts
	for _, w := range resp.Msg.Warehouses {
		if w.WarehouseId == e.defaultWarehouse(t) {
			main = w
		}
	}
	require.NotNil(t, main)
	require.Empty(t, main.CashAccountId, "nothing set up on a fresh install")
	require.Empty(t, main.NonCashAccountId)
}
