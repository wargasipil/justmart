package purchasing_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/purchasing_iface/v1"
)

// acceptance: RET-10
func TestCancelSupplierReturn_ReleasesTheHoldOnlyWhilePrepared(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	_, _, _, _, lot := e.poLot(t, "CX", 10, 500)
	r := e.prepare(t, line(lot, 6))
	require.Equal(t, int64(4), e.free(t, lot))

	resp, err := e.returns.CancelSupplierReturn(e.ctx, connect.NewRequest(&pb.CancelSupplierReturnRequest{Id: r.Id, Reason: "salah pilih"}))
	require.NoError(t, err)
	got := resp.Msg.PurchaseReturn
	require.Equal(t, pb.SupplierReturnStatus_SUPPLIER_RETURN_STATUS_CANCELLED, got.Status)
	require.Equal(t, "salah pilih", got.CancelReason)
	require.Zero(t, got.OpenAmount)
	require.Equal(t, int64(10), e.free(t, lot)) // sellable again
	require.Equal(t, int64(10), e.batchOnHand(t, lot))

	// A sent return cannot be cancelled.
	r2 := e.prepare(t, line(lot, 1))
	e.send(t, r2.Id)
	_, err = e.returns.CancelSupplierReturn(e.ctx, connect.NewRequest(&pb.CancelSupplierReturnRequest{Id: r2.Id, Reason: "salah input"}))
	requireRetToken(t, err, connect.CodeFailedPrecondition, "purchasing.return_not_cancellable")
}
