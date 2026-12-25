package purchasing_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// acceptance: RET-22
func TestListPurchaseReturns_OverdueAfterFourteenDaysSent(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	_, prod, _, _, lot := e.poLot(t, "OD", 10, 500)
	old := e.send(t, e.prepare(t, line(lot, 1)).Id)
	fresh := e.send(t, e.prepare(t, line(lot, 1)).Id)
	_ = prod
	// The first was sent 17 days ago.
	require.NoError(t, e.db.Model(&model.PurchaseReturn{}).Where("id = ?", old.Id).
		Update("sent_at", time.Now().AddDate(0, 0, -17)).Error)

	resp, err := e.returns.ListPurchaseReturns(e.ctx, connect.NewRequest(&pb.ListPurchaseReturnsRequest{OverdueOnly: true}))
	require.NoError(t, err)
	require.Equal(t, int32(1), resp.Msg.Total)
	got := resp.Msg.Returns[0]
	require.Equal(t, old.Id, got.Id)
	require.True(t, got.Overdue)
	require.Equal(t, int32(17), got.DaysSinceSent)

	g, err := e.returns.GetPurchaseReturn(e.ctx, connect.NewRequest(&pb.GetPurchaseReturnRequest{Id: fresh.Id}))
	require.NoError(t, err)
	require.False(t, g.Msg.PurchaseReturn.Overdue)

	sum, err := e.returns.GetPurchaseReturnsSummary(e.ctx, connect.NewRequest(&pb.GetPurchaseReturnsSummaryRequest{}))
	require.NoError(t, err)
	require.Equal(t, int32(1), sum.Msg.Overdue)

	// Settled, it is no reminder any more.
	_, err = e.settle(&pb.SettleSupplierReturnRequest{Id: old.Id, MoneyForm: pb.ReturnMoneyForm_RETURN_MONEY_FORM_CREDIT,
		Lines: []*pb.SettleLineInput{money(old.Items[0].Id, 500)}})
	require.NoError(t, err)
	resp, err = e.returns.ListPurchaseReturns(e.ctx, connect.NewRequest(&pb.ListPurchaseReturnsRequest{OverdueOnly: true}))
	require.NoError(t, err)
	require.Zero(t, resp.Msg.Total)
}

// acceptance: RET-24
func TestListPurchaseReturns_ChipsCountTheListsSet(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	supA, _, _, _, lotA := e.poLot(t, "LA", 10, 500)
	_, _, _, _, lotB := e.poLot(t, "LB", 10, 500)
	e.prepare(t, line(lotA, 1))                        // A: prepared
	sentA := e.send(t, e.prepare(t, line(lotA, 1)).Id) // A: sent
	cancelled := e.prepare(t, line(lotB, 1))           // B: cancelled
	_, err := e.returns.CancelSupplierReturn(e.ctx, connect.NewRequest(&pb.CancelSupplierReturnRequest{Id: cancelled.Id, Reason: "salah input"}))
	require.NoError(t, err)

	count := func(req *pb.ListPurchaseReturnsRequest) int32 {
		resp, err := e.returns.ListPurchaseReturns(e.ctx, connect.NewRequest(req))
		require.NoError(t, err)
		return resp.Msg.Total
	}
	sum, err := e.returns.GetPurchaseReturnsSummary(e.ctx, connect.NewRequest(&pb.GetPurchaseReturnsSummaryRequest{}))
	require.NoError(t, err)
	s := sum.Msg
	require.Equal(t, count(&pb.ListPurchaseReturnsRequest{NeedsAction: true}), s.NeedsAction)
	require.Equal(t, int32(2), s.NeedsAction)
	require.Equal(t, count(&pb.ListPurchaseReturnsRequest{Statuses: []pb.SupplierReturnStatus{pb.SupplierReturnStatus_SUPPLIER_RETURN_STATUS_CANCELLED}}), s.Cancelled)
	require.Equal(t, count(&pb.ListPurchaseReturnsRequest{}), s.All)
	require.Equal(t, int64(1000), s.OpenAmount) // two open lines of 500

	// Supplier + search filters apply to both.
	sumA, err := e.returns.GetPurchaseReturnsSummary(e.ctx, connect.NewRequest(&pb.GetPurchaseReturnsSummaryRequest{SupplierId: supA}))
	require.NoError(t, err)
	require.Equal(t, count(&pb.ListPurchaseReturnsRequest{SupplierId: supA}), sumA.Msg.All)
	require.Equal(t, int32(2), sumA.Msg.All)
	require.Equal(t, int32(1), count(&pb.ListPurchaseReturnsRequest{Query: sentA.ReturnNo}))
	require.Equal(t, int32(1), count(&pb.ListPurchaseReturnsRequest{Query: "pbf lb"}))
	require.Equal(t, int32(2), count(&pb.ListPurchaseReturnsRequest{BatchId: lotA}))
}
