package transfer_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
)

// acceptance: TRANSFER-20
func TestCancelTransferRequest_OnlyTheRequesterWhileItWaits(t *testing.T) {
	t.Parallel()
	e := newReqEnv(t)
	p := e.product(t, "Paracetamol 500 mg")
	reqID, requester := e.staff(t, cashier, e.to)
	_, colleague := e.staff(t, cashier, e.to)
	_, srcCashier := e.staff(t, cashier, e.from)

	r := e.request(t, requester, e.from, e.to, p, 3)
	require.True(t, r.CanCancel)

	// Not the owner, not an approver, not a colleague of the same warehouse.
	for _, ctx := range [](func() error){
		func() error { _, err := e.cancel(e.owner(), r.Id); return err },
		func() error { _, err := e.cancel(srcCashier, r.Id); return err },
		func() error { _, err := e.cancel(colleague, r.Id); return err },
	} {
		requireToken(t, ctx(), connect.CodePermissionDenied, "transfer_request.not_requester")
	}
	got, err := e.get(e.owner(), r.Id)
	require.NoError(t, err)
	require.False(t, got.CanCancel, "the owner sees no Batalkan on someone else's request")

	got, err = e.cancel(requester, r.Id)
	require.NoError(t, err)
	require.Equal(t, statusCancelled, got.Status)
	require.Equal(t, reqID, got.DecidedBy)
	require.False(t, got.CanCancel)
	require.False(t, got.CanApprove)

	_, err = e.cancel(requester, r.Id)
	requireToken(t, err, connect.CodeFailedPrecondition, "transfer_request.not_pending")
	_, err = e.approve(e.owner(), r.Id)
	requireToken(t, err, connect.CodeFailedPrecondition, "transfer_request.not_pending")

	// An approved request cannot be cancelled either.
	e.lot(t, p, "P1", inDays(90), 10, e.from)
	r2 := e.request(t, requester, e.from, e.to, p, 3)
	_, err = e.approve(srcCashier, r2.Id)
	require.NoError(t, err)
	_, err = e.cancel(requester, r2.Id)
	requireToken(t, err, connect.CodeFailedPrecondition, "transfer_request.not_pending")
}
