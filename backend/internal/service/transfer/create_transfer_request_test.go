package transfer_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	"github.com/justmart/backend/internal/model"
)

// acceptance: TRANSFER-13
func TestCreateTransferRequest_SavesWithoutMovingStock(t *testing.T) {
	t.Parallel()
	e := newReqEnv(t)
	amox := e.product(t, "Amoxicillin 500 mg")
	ome := e.product(t, "Omeprazole 20 mg")
	lotA := e.lot(t, amox, "A1", inDays(200), 80, e.from)
	e.lot(t, ome, "O1", inDays(300), 24, e.from)

	r := e.request(t, e.owner(), e.from, e.to, amox, 30, ome, 10)
	require.Regexp(t, `^TRQ-\d{4}-0001$`, r.RequestNo)
	require.Equal(t, statusRequested, r.Status)
	require.Equal(t, "restock toko", r.Note, "the note is trimmed")
	require.Equal(t, e.ownerID, r.RequestedBy)
	require.EqualValues(t, 2, r.LineCount)
	require.EqualValues(t, 40, r.TotalQty)
	require.Len(t, r.Lines, 2)
	require.Equal(t, "Amoxicillin 500 mg", r.Lines[0].ProductName, "lines keep the order they were entered")
	require.Equal(t, "strip", r.Lines[0].BaseUnit)
	require.EqualValues(t, 80, r.Lines[0].Available, "what the source can move now")
	require.True(t, r.CanApprove)
	require.True(t, r.CanCancel)
	require.Equal(t, "Toko Depan", r.ToWarehouseName)

	// Nothing moved, no transfer was made.
	require.EqualValues(t, 80, e.qtyIn(t, lotA, e.from))
	require.EqualValues(t, 0, e.qtyIn(t, lotA, e.to))
	require.EqualValues(t, 0, e.transferCount(t))

	// A request may ask for more than the source has today (approval checks).
	r2 := e.request(t, e.owner(), e.from, e.to, amox, 500)
	require.Regexp(t, `^TRQ-\d{4}-0002$`, r2.RequestNo)
}

// acceptance: TRANSFER-14
func TestCreateTransferRequest_WhoMayRequest(t *testing.T) {
	t.Parallel()
	e := newReqEnv(t)
	p := e.product(t, "Paracetamol 500 mg")
	other := seedWarehouse(t, e.db, "BKS", "Cabang Bekasi")

	_, srcCashier := e.staff(t, cashier, e.from)
	_, dstApoteker := e.staff(t, apoteker, e.to)
	_, outsider := e.staff(t, cashier, other)
	_, adminNoMember := e.staff(t, admin)

	for name, ctx := range map[string]context.Context{"source member": srcCashier, "target member": dstApoteker, "admin": adminNoMember, "owner": e.owner()} {
		_, err := e.tryRequest(ctx, e.from, e.to, p, 5)
		require.NoError(t, err, name)
	}
	_, err := e.tryRequest(outsider, e.from, e.to, p, 5)
	requireToken(t, err, connect.CodePermissionDenied, "transfer_request.not_allowed")
}

// acceptance: TRANSFER-22
func TestCreateTransferRequest_Validation(t *testing.T) {
	t.Parallel()
	e := newReqEnv(t)
	p := e.product(t, "Paracetamol 500 mg")
	ctx := e.owner()

	_, err := e.tryRequest(ctx, "", e.to, p, 1)
	requireToken(t, err, connect.CodeInvalidArgument, "transfer.warehouse_required")
	_, err = e.tryRequest(ctx, e.from, e.from, p, 1)
	requireToken(t, err, connect.CodeInvalidArgument, "transfer.same_warehouse")
	_, err = e.tryRequest(ctx, e.from, e.to)
	requireToken(t, err, connect.CodeInvalidArgument, "transfer.lines_required")
	_, err = e.tryRequest(ctx, e.from, e.to, p, 0)
	requireToken(t, err, connect.CodeInvalidArgument, "transfer.qty_invalid")
	_, err = e.tryRequest(ctx, e.from, e.to, p, 1, p, 2)
	requireToken(t, err, connect.CodeInvalidArgument, "transfer_request.duplicate_product")

	archived := e.product(t, "Old syrup")
	require.NoError(t, e.db.Model(&model.Product{}).Where("id = ?", archived).Update("active", false).Error)
	_, err = e.tryRequest(ctx, e.from, e.to, archived, 1)
	requireToken(t, err, connect.CodeFailedPrecondition, "transfer_request.product_not_found")

	require.NoError(t, e.db.Model(&model.Warehouse{}).Where("id = ?", e.to).Update("active", false).Error)
	_, err = e.tryRequest(ctx, e.from, e.to, p, 1)
	requireToken(t, err, connect.CodeFailedPrecondition, "transfer_request.warehouse_inactive")
}
