package purchasing_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/purchasing_iface/v1"
)

// The Retur & saldo tiles: credit, open returns, this year's loss (RET-15/17
// cover the figures as they change; this pins the open-returns tile).
func TestGetSupplierCredit_OpenReturnsTile(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup, _, _, _, lot := e.poLot(t, "GC", 10, 500)
	e.prepare(t, line(lot, 2))
	e.send(t, e.prepare(t, line(lot, 3)).Id)
	c := e.credit(t, sup)
	require.Equal(t, int32(2), c.OpenReturns)
	require.Equal(t, int64(2500), c.OpenReturnsAmount)
	require.Zero(t, c.Balance)

	_, err := e.returns.GetSupplierCredit(e.ctx, connect.NewRequest(&pb.GetSupplierCreditRequest{}))
	requireRetToken(t, err, connect.CodeInvalidArgument, "purchasing.supplier_required")
}
