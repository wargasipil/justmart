package transfer_test

import (
	"context"
	"sync"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	warehouseifacev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
)

// acceptance: TRANSFER-15
func TestApproveTransferRequest_WhoMayDecide(t *testing.T) {
	t.Parallel()
	e := newReqEnv(t)
	p := e.product(t, "Paracetamol 500 mg")
	e.lot(t, p, "P1", inDays(100), 100, e.from)

	_, srcCashier := e.staff(t, cashier, e.from)
	_, dstCashier := e.staff(t, cashier, e.to)
	_, adminNoMember := e.staff(t, admin)

	// A member of only the TARGET asks, but cannot approve or reject its own request.
	r := e.request(t, dstCashier, e.from, e.to, p, 5)
	require.False(t, r.CanApprove)
	_, err := e.approve(dstCashier, r.Id)
	requireToken(t, err, connect.CodePermissionDenied, "transfer_request.not_allowed")
	_, err = e.reject(dstCashier, r.Id, "no")
	requireToken(t, err, connect.CodePermissionDenied, "transfer_request.not_allowed")

	// A member of the SOURCE may, and sees it as approvable.
	got, err := e.get(srcCashier, r.Id)
	require.NoError(t, err)
	require.True(t, got.CanApprove)
	res, err := e.approve(srcCashier, r.Id)
	require.NoError(t, err)
	require.Equal(t, statusApproved, res.Request.Status)

	// Owner/admin always, member or not.
	r2 := e.request(t, dstCashier, e.from, e.to, p, 5)
	_, err = e.reject(adminNoMember, r2.Id, "stok untuk promo")
	require.NoError(t, err)
	r3 := e.request(t, dstCashier, e.from, e.to, p, 5)
	_, err = e.approve(e.owner(), r3.Id)
	require.NoError(t, err)
}

// acceptance: TRANSFER-16
func TestApproveTransferRequest_PicksLotsFEFOAtApproval(t *testing.T) {
	t.Parallel()
	e := newReqEnv(t)
	p := e.product(t, "Amoxicillin 500 mg")
	expired := e.lot(t, p, "X0", inDays(-3), 50, e.from)
	jun := e.lot(t, p, "J6", inDays(180), 40, e.from)
	mar := e.lot(t, p, "M3", inDays(90), 10, e.from)
	today := e.lot(t, p, "T0", inDays(0), 5, e.from)

	r := e.request(t, e.owner(), e.from, e.to, p, 30)
	res, err := e.approve(e.owner(), r.Id)
	require.NoError(t, err)

	require.Equal(t, statusApproved, res.Request.Status)
	require.Equal(t, e.ownerID, res.Request.DecidedBy)
	require.NotZero(t, res.Request.DecidedAt)
	require.NotEmpty(t, res.Request.TransferId)
	require.Regexp(t, `^TRF-\d{4}-\d{4}$`, res.Request.TransferNo)
	require.Equal(t, res.Request.TransferId, res.Transfer.Id)
	require.Equal(t, "restock toko", res.Transfer.Note)

	// Today's lot (still usable) first, then March, then 15 of June; the
	// expired lot stays where it is.
	require.EqualValues(t, 0, e.qtyIn(t, today, e.from))
	require.EqualValues(t, 5, e.qtyIn(t, today, e.to))
	require.EqualValues(t, 10, e.qtyIn(t, mar, e.to))
	require.EqualValues(t, 15, e.qtyIn(t, jun, e.to))
	require.EqualValues(t, 25, e.qtyIn(t, jun, e.from))
	require.EqualValues(t, 50, e.qtyIn(t, expired, e.from))
	require.EqualValues(t, 0, e.qtyIn(t, expired, e.to))
	require.Len(t, res.Transfer.Lines, 3)

	// A decided request no longer offers actions.
	require.False(t, res.Request.CanApprove)
	require.False(t, res.Request.CanCancel)
}

// acceptance: TRANSFER-17
func TestApproveTransferRequest_StockChangedSinceRequest(t *testing.T) {
	t.Parallel()
	e := newReqEnv(t)
	p := e.product(t, "Omeprazole 20 mg")
	lot1 := e.lot(t, p, "L1", inDays(200), 20, e.from)

	r := e.request(t, e.owner(), e.from, e.to, p, 15)

	// Sold down to 8 after the request: approval refuses, nothing moves, the
	// request keeps waiting.
	require.NoError(t, e.db.Create(&model.StockMovement{
		BatchID: lot1, Qty: -12, Type: "SALE", Reason: "sold", UserID: e.ownerID, WarehouseID: e.from,
	}).Error)
	got, err := e.get(e.owner(), r.Id)
	require.NoError(t, err)
	require.EqualValues(t, 8, got.Lines[0].Available)
	_, err = e.approve(e.owner(), r.Id)
	requireToken(t, err, connect.CodeFailedPrecondition, "transfer_request.insufficient_stock")
	// The refusal names the product and what the source holds (card E3).
	short := errs.CommonOf(err).GetInsufficientStock()
	require.Equal(t, "Omeprazole 20 mg", short.GetProductName())
	require.EqualValues(t, 8, short.GetAvailable())
	require.EqualValues(t, 15, short.GetRequested())
	require.EqualValues(t, 8, e.qtyIn(t, lot1, e.from))
	require.EqualValues(t, 0, e.transferCount(t))
	got, err = e.get(e.owner(), r.Id)
	require.NoError(t, err)
	require.Equal(t, statusRequested, got.Status)

	// A delivery arrives later with an EARLIER expiry: approval picks it
	// first, because lots are chosen when approving, not when asking.
	lot0 := e.lot(t, p, "L0", inDays(30), 10, e.from)
	_, err = e.approve(e.owner(), r.Id)
	require.NoError(t, err)
	require.EqualValues(t, 10, e.qtyIn(t, lot0, e.to))
	require.EqualValues(t, 5, e.qtyIn(t, lot1, e.to))
	require.EqualValues(t, 3, e.qtyIn(t, lot1, e.from))
}

// acceptance: TRANSFER-18
func TestApproveTransferRequest_OnlyOnce(t *testing.T) {
	t.Parallel()
	e := newReqEnv(t)
	p := e.product(t, "Vitamin C 500 mg")
	lot := e.lot(t, p, "V1", inDays(200), 100, e.from)
	r := e.request(t, e.owner(), e.from, e.to, p, 30)

	// Two approvers press at the same moment: exactly one transfer.
	_, adminCtx := e.staff(t, admin)
	var wg sync.WaitGroup
	errs := make([]error, 2)
	for i, ctx := range []context.Context{e.owner(), adminCtx} {
		wg.Add(1)
		go func(i int, ctx context.Context) {
			defer wg.Done()
			_, errs[i] = e.approve(ctx, r.Id)
		}(i, ctx)
	}
	wg.Wait()
	ok := 0
	for _, err := range errs {
		if err == nil {
			ok++
			continue
		}
		requireToken(t, err, connect.CodeFailedPrecondition, "transfer_request.not_pending")
	}
	require.Equal(t, 1, ok)
	require.EqualValues(t, 1, e.transferCount(t))
	require.EqualValues(t, 30, e.qtyIn(t, lot, e.to))

	// And again later: still refused, still one transfer.
	_, err := e.approve(e.owner(), r.Id)
	requireToken(t, err, connect.CodeFailedPrecondition, "transfer_request.not_pending")
	require.EqualValues(t, 1, e.transferCount(t))
}

// acceptance: TRANSFER-23
func TestApproveTransferRequest_TransferLinksBack(t *testing.T) {
	t.Parallel()
	e := newReqEnv(t)
	p := e.product(t, "Betadine 30 ml")
	e.lot(t, p, "B1", inDays(200), 9, e.from)
	r := e.request(t, e.owner(), e.from, e.to, p, 9)
	res, err := e.approve(e.owner(), r.Id)
	require.NoError(t, err)
	require.Equal(t, r.Id, res.Transfer.RequestId)
	require.Equal(t, r.RequestNo, res.Transfer.RequestNo)

	// A transfer made directly carries no request.
	lot := e.lot(t, p, "B2", inDays(200), 4, e.from)
	tr, err := transferSvc(e).CreateTransfer(e.owner(), connect.NewRequest(&warehouseifacev1.CreateTransferRequest{
		FromWarehouseId: e.from, ToWarehouseId: e.to,
		Lines: []*warehouseifacev1.CreateTransferLineInput{{BatchId: lot, Qty: 4}},
	}))
	require.NoError(t, err)
	require.Empty(t, tr.Msg.Transfer.RequestNo)
}
