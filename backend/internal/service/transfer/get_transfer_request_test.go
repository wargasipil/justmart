package transfer_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
)

// acceptance: TRANSFER-21
func TestGetTransferRequest_OutsideYourWarehousesIsNotFound(t *testing.T) {
	t.Parallel()
	e := newReqEnv(t)
	p := e.product(t, "Paracetamol 500 mg")
	other := seedWarehouse(t, e.db, "BKS", "Cabang Bekasi")
	_, outsider := e.staff(t, cashier, other)
	_, target := e.staff(t, apoteker, e.to)
	_, adminNoMember := e.staff(t, admin)

	r := e.request(t, e.owner(), e.from, e.to, p, 2)

	_, err := e.get(outsider, r.Id)
	requireToken(t, err, connect.CodeNotFound, "transfer_request.not_found")
	_, err = e.approve(outsider, r.Id)
	requireToken(t, err, connect.CodeNotFound, "transfer_request.not_found")

	got, err := e.get(target, r.Id)
	require.NoError(t, err)
	require.False(t, got.CanApprove)
	require.NotEmpty(t, got.RequestedByName)

	got, err = e.get(adminNoMember, r.Id)
	require.NoError(t, err)
	require.True(t, got.CanApprove)

	_, err = e.get(e.owner(), "00000000-0000-0000-0000-000000000000")
	requireToken(t, err, connect.CodeNotFound, "transfer_request.not_found")
}
