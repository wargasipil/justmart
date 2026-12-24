package purchasing_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	pb "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/model"
	batchsvc "github.com/justmart/backend/internal/service/batch"
)

func newBatchSvc(e *poEnv) *batchsvc.BatchService { return batchsvc.NewBatchService(e.db) }

// acceptance: RET-11
func TestSendSupplierReturn_GoodsLeaveAsAReturnMovement(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	_, _, poID, _, lot := e.poLot(t, "SD", 10, 500)
	before := e.getPO(t, poID)
	r := e.prepare(t, line(lot, 4))

	sent := e.send(t, r.Id)
	require.Equal(t, pb.SupplierReturnStatus_SUPPLIER_RETURN_STATUS_SENT, sent.Status)
	require.NotZero(t, sent.SentAt)
	require.Equal(t, int64(6), e.batchOnHand(t, lot))
	require.Equal(t, int64(6), e.free(t, lot)) // no hold left

	var mv model.StockMovement
	require.NoError(t, e.db.Where("batch_id = ? AND type = ?", lot, "PURCHASE_RETURN").First(&mv).Error)
	require.Equal(t, int32(-4), mv.Qty)
	require.NotNil(t, mv.PurchaseReturnItemID)
	require.Equal(t, sent.Items[0].Id, *mv.PurchaseReturnItemID)

	// The order the lot arrived on is untouched: the return settles itself.
	after := e.getPO(t, poID)
	require.Equal(t, before.Items[0].ReceivedQty, after.Items[0].ReceivedQty)
	require.Equal(t, before.Outstanding, after.Outstanding)

	// Only a prepared return is sent.
	_, err := e.returns.SendSupplierReturn(e.ctx, connect.NewRequest(&pb.SendSupplierReturnRequest{Id: r.Id}))
	requireRetToken(t, err, connect.CodeFailedPrecondition, "purchasing.return_not_sendable")
}

// acceptance: RET-20
func TestSendSupplierReturn_RefusedInsideClosedBooks(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup, prod, _, _, lot := e.poLot(t, "TB", 10, 500)
	acc, fin := e.account(t, "Kas")
	r := e.prepare(t, line(lot, 2))
	e.send(t, r.Id)
	// A second return of the same supplier, still prepared.
	lot2 := e.handLot(t, prod, &sup, 5, 500)
	r2 := e.prepare(t, line(lot2, 1))

	yesterday := time.Now().AddDate(0, 0, -1)
	_, err := fin.CloseBooks(e.ctx, connect.NewRequest(&financeifacev1.CloseBooksRequest{ClosedThrough: yesterday.Format("2006-01-02")}))
	require.NoError(t, err)
	past := yesterday.Unix()

	_, err = e.returns.SendSupplierReturn(e.ctx, connect.NewRequest(&pb.SendSupplierReturnRequest{Id: r2.Id, SentOn: past}))
	requireRetToken(t, err, connect.CodeFailedPrecondition, "finance.period_closed")
	_, err = e.settle(&pb.SettleSupplierReturnRequest{Id: r.Id, SettledOn: past, MoneyForm: pb.ReturnMoneyForm_RETURN_MONEY_FORM_REFUND,
		AccountId: acc, Lines: []*pb.SettleLineInput{money(r.Items[0].Id, 1000)}})
	requireRetToken(t, err, connect.CodeFailedPrecondition, "finance.period_closed")
	_, err = e.returns.CashOutSupplierCredit(e.ctx, connect.NewRequest(&pb.CashOutSupplierCreditRequest{
		SupplierId: sup, AccountId: acc, Amount: 1, ReceivedOn: past}))
	requireRetToken(t, err, connect.CodeFailedPrecondition, "finance.period_closed")

	// Today is open.
	e.send(t, r2.Id)
	_, err = e.settle(&pb.SettleSupplierReturnRequest{Id: r.Id, MoneyForm: pb.ReturnMoneyForm_RETURN_MONEY_FORM_REFUND,
		AccountId: acc, Lines: []*pb.SettleLineInput{money(r.Items[0].Id, 1000)}})
	require.NoError(t, err)

	// A future date is refused too.
	_, err = e.returns.SendSupplierReturn(e.ctx, connect.NewRequest(&pb.SendSupplierReturnRequest{Id: r2.Id,
		SentOn: time.Now().Add(48 * time.Hour).Unix()}))
	require.Error(t, err)
}
