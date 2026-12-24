package purchasing_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	pb "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/errs"
)

// acceptance: RET-3
func TestCreateSupplierReturn_FromALotWithoutAnOrderHoldsTheQty(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup := e.seedSupplier(t, "S-H1", "PBF Hand")
	prod, box := e.seedProductWithBox(t, "P-H1", "Amoxicillin", 100, 10)
	lot := e.handLot(t, prod, &sup, 50, 300) // 50 tablet at 300

	r := e.prepare(t, &pb.SupplierReturnLineInput{BatchId: lot, Qty: 2, ProductUnitId: box,
		Reason: pb.ReturnReason_RETURN_REASON_EXPIRED, Note: "ED dekat"})
	require.Equal(t, pb.SupplierReturnStatus_SUPPLIER_RETURN_STATUS_PREPARED, r.Status)
	require.Equal(t, sup, r.SupplierId)
	require.Empty(t, r.PurchaseOrderId)
	require.Len(t, r.Items, 1)
	require.Equal(t, int32(20), r.Items[0].Qty) // 2 box = 20 tablet
	require.Equal(t, "box", r.Items[0].UnitName)
	require.Equal(t, int64(20*300), r.Items[0].ValueAmount)
	require.Equal(t, int64(20*300), r.RefundAmount)
	require.Equal(t, int64(20*300), r.OpenAmount)
	require.Equal(t, pb.ReturnReason_RETURN_REASON_EXPIRED, r.Items[0].ReasonCode)

	// Held, not moved: the lot still has 50, 30 of them free.
	require.Equal(t, int64(50), e.batchOnHand(t, lot))
	require.Equal(t, int64(30), e.free(t, lot))
}

// acceptance: RET-4
func TestCreateSupplierReturn_OneSupplierPerReturn(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	supA, prodA, _, _, lotA := e.poLot(t, "A", 10, 500)
	supB := e.seedSupplier(t, "S-B", "PBF B")
	lotB := e.handLot(t, prodA, &supB, 5, 500)
	lotNone := e.handLot(t, prodA, nil, 5, 500)

	_, err := e.returns.CreateSupplierReturn(e.ctx, connect.NewRequest(&pb.CreateSupplierReturnRequest{
		Lines: []*pb.SupplierReturnLineInput{line(lotA, 1), line(lotB, 1)}}))
	requireRetToken(t, err, connect.CodeFailedPrecondition, "purchasing.return_supplier_mismatch")
	d, ok := errs.Detail[*pb.PurchaseReturnServiceErr](err)
	require.True(t, ok)
	require.Equal(t, lotB, d.GetSupplierMismatch().BatchId)
	require.Equal(t, "PBF A", d.GetSupplierMismatch().SupplierName)
	require.Equal(t, "PBF B", d.GetSupplierMismatch().OtherSupplierName)

	// A lot with no supplier joins the return of the other lot's supplier.
	r := e.prepare(t, line(lotA, 1), line(lotNone, 2))
	require.Equal(t, supA, r.SupplierId)
	require.Len(t, r.Items, 2)

	// A lot with no supplier alone needs a supplier named.
	_, err = e.returns.CreateSupplierReturn(e.ctx, connect.NewRequest(&pb.CreateSupplierReturnRequest{
		Lines: []*pb.SupplierReturnLineInput{line(lotNone, 1)}}))
	requireRetToken(t, err, connect.CodeInvalidArgument, "purchasing.supplier_required")
}

// acceptance: RET-5
func TestCreateSupplierReturn_AtMostWhatTheLotHasFree(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	_, _, _, _, lot := e.poLot(t, "F", 10, 500)
	e.prepare(t, line(lot, 7))

	_, err := e.returns.CreateSupplierReturn(e.ctx, connect.NewRequest(&pb.CreateSupplierReturnRequest{
		Lines: []*pb.SupplierReturnLineInput{line(lot, 4)}}))
	requireRetToken(t, err, connect.CodeFailedPrecondition, "purchasing.return_exceeds_on_hand")
	short := errs.CommonOf(err).GetLotInsufficientStock()
	require.Equal(t, int64(3), short.Available)
	require.Equal(t, int64(4), short.Requested)

	// The same lot twice, and a line with no reason, are refused.
	_, err = e.returns.CreateSupplierReturn(e.ctx, connect.NewRequest(&pb.CreateSupplierReturnRequest{
		Lines: []*pb.SupplierReturnLineInput{line(lot, 1), line(lot, 1)}}))
	requireRetToken(t, err, connect.CodeInvalidArgument, "purchasing.return_duplicate_batch")
	_, err = e.returns.CreateSupplierReturn(e.ctx, connect.NewRequest(&pb.CreateSupplierReturnRequest{
		Lines: []*pb.SupplierReturnLineInput{{BatchId: lot, Qty: 1}}}))
	requireRetToken(t, err, connect.CodeInvalidArgument, "purchasing.reason_required")
}

// acceptance: RET-8
func TestCreateSupplierReturn_BatchReadsShowTheHold(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	_, prod, _, _, lot := e.poLot(t, "BR", 10, 500)
	r := e.prepare(t, line(lot, 4))

	resp, err := newBatchSvc(e).ListBatches(e.ctx, connect.NewRequest(&inventoryifacev1.ListBatchesRequest{ProductId: prod}))
	require.NoError(t, err)
	require.Len(t, resp.Msg.Batches, 1)
	b := resp.Msg.Batches[0]
	require.Equal(t, int64(10), b.CurrentQuantity) // still the shop's stock
	require.Equal(t, int64(4), b.HeldQty)
	require.Equal(t, []string{r.ReturnNo}, b.HeldReturnNos)
}
