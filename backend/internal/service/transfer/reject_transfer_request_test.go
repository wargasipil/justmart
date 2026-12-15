package transfer_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
)

// acceptance: TRANSFER-19
func TestRejectTransferRequest_NeedsAReason(t *testing.T) {
	t.Parallel()
	e := newReqEnv(t)
	p := e.product(t, "Paracetamol 500 mg")
	lot := e.lot(t, p, "P1", inDays(100), 40, e.from)
	r := e.request(t, e.owner(), e.from, e.to, p, 10)

	_, err := e.reject(e.owner(), r.Id, "   ")
	requireToken(t, err, connect.CodeInvalidArgument, "transfer_request.reason_required")

	got, err := e.reject(e.owner(), r.Id, " stok untuk promo minggu ini ")
	require.NoError(t, err)
	require.Equal(t, statusRejected, got.Status)
	require.Equal(t, "stok untuk promo minggu ini", got.RejectReason)
	require.Equal(t, e.ownerID, got.DecidedBy)
	require.NotZero(t, got.DecidedAt)
	require.Empty(t, got.TransferId)
	require.EqualValues(t, 0, got.Lines[0].Available, "a decided request no longer reads stock")

	// A rejected request cannot be approved, rejected again or cancelled.
	_, err = e.approve(e.owner(), r.Id)
	requireToken(t, err, connect.CodeFailedPrecondition, "transfer_request.not_pending")
	_, err = e.reject(e.owner(), r.Id, "again")
	requireToken(t, err, connect.CodeFailedPrecondition, "transfer_request.not_pending")
	_, err = e.cancel(e.owner(), r.Id)
	requireToken(t, err, connect.CodeFailedPrecondition, "transfer_request.not_pending")
	require.EqualValues(t, 40, e.qtyIn(t, lot, e.from))
	require.EqualValues(t, 0, e.transferCount(t))
}
