package purchasing_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/model"
)

func TestPayPurchase_HappyPath(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	supID := e.seedSupplier(t, "SUP-PP", "Pay supplier")
	prodID := e.seedProduct(t, "pp-sku", "PP product", 1000)
	po := e.createPO(t, supID, prodID, 10, 1000) // ordered_total 10000
	e.sendPO(t, po.Id)                           // a draft cannot be paid (card BF2)

	// Partial payment of 4000.
	resp, err := e.payments.PayPurchase(e.ctx, connect.NewRequest(&purchasingifacev1.PayPurchaseRequest{
		PurchaseOrderId: po.Id,
		Amount:          4000,
	}))
	require.NoError(t, err)
	require.Equal(t, po.Id, resp.Msg.PurchaseOrderId)
	require.Equal(t, int64(4000), resp.Msg.PaidAmount)
	require.Equal(t, int64(6000), resp.Msg.Outstanding)

	// Second payment accumulates.
	resp2, err := e.payments.PayPurchase(e.ctx, connect.NewRequest(&purchasingifacev1.PayPurchaseRequest{
		PurchaseOrderId: po.Id,
		Amount:          1000,
	}))
	require.NoError(t, err)
	require.Equal(t, int64(5000), resp2.Msg.PaidAmount)
	require.Equal(t, int64(5000), resp2.Msg.Outstanding)
}

func TestPayPurchase_NonPositiveAmount(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	supID := e.seedSupplier(t, "SUP-PP2", "Pay supplier 2")
	prodID := e.seedProduct(t, "pp2-sku", "PP2 product", 1000)
	po := e.createPO(t, supID, prodID, 1, 1000)
	e.sendPO(t, po.Id) // a draft cannot be paid (card BF2)

	_, err := e.payments.PayPurchase(e.ctx, connect.NewRequest(&purchasingifacev1.PayPurchaseRequest{
		PurchaseOrderId: po.Id,
		Amount:          0, // must be > 0
	}))
	require.Error(t, err)
	require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err))
}

func TestPayPurchase_VoidedRejected(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	supID := e.seedSupplier(t, "SUP-PP3", "Pay supplier 3")
	prodID := e.seedProduct(t, "pp3-sku", "PP3 product", 1000)
	po := e.createPO(t, supID, prodID, 1, 1000)
	e.sendPO(t, po.Id) // a draft cannot be paid (card BF2)
	_, err := e.pos.VoidPurchaseOrder(e.ctx, connect.NewRequest(&purchasingifacev1.VoidPurchaseOrderRequest{Id: po.Id}))
	require.NoError(t, err)

	// Cannot pay a voided PO.
	_, err = e.payments.PayPurchase(e.ctx, connect.NewRequest(&purchasingifacev1.PayPurchaseRequest{
		PurchaseOrderId: po.Id,
		Amount:          500,
	}))
	require.Error(t, err)
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
}

// Owner decision 2026-12-08: a payment may not exceed what is still owed.
// Paying exactly the rest is fine (even before anything arrived); one rupiah
// more is refused and changes nothing; a settled order takes no more.
func TestPayPurchase_RefusesMoreThanOwed(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	supID := e.seedSupplier(t, "SUP-PP4", "Pay supplier 4")
	prodID := e.seedProduct(t, "pp4-sku", "PP4 product", 1000)
	po := e.createPO(t, supID, prodID, 5, 1000) // ordered_total 5000, nothing received
	e.sendPO(t, po.Id)                          // a draft cannot be paid (card BF2)

	pay := func(amount int64) error {
		_, err := e.payments.PayPurchase(e.ctx, connect.NewRequest(&purchasingifacev1.PayPurchaseRequest{
			PurchaseOrderId: po.Id, Amount: amount,
		}))
		return err
	}
	requireOverpay := func(err error) {
		t.Helper()
		require.Error(t, err)
		var ce *connect.Error
		require.ErrorAs(t, err, &ce)
		require.Equal(t, connect.CodeFailedPrecondition, ce.Code())
		require.Equal(t, "purchasing.overpay", ce.Message())
	}

	require.NoError(t, pay(3000))
	requireOverpay(pay(2001))
	require.Equal(t, int64(3000), e.getPO(t, po.Id).PaidAmount, "a refused payment changes nothing")
	var rows, outbox int64
	require.NoError(t, e.db.Model(&model.SupplierPayment{}).Where("purchase_order_id = ?", po.Id).Count(&rows).Error)
	// Only the payment's own event: the PO's other writes announce themselves to the stock report too.
	require.NoError(t, e.db.Model(&events.Outbox{}).Where("topic = ?", events.TopicSupplierPaymentRecorded).Count(&outbox).Error)
	require.Equal(t, int64(1), rows)
	require.Equal(t, int64(1), outbox)

	require.NoError(t, pay(2000), "exactly what is left is fine")
	requireOverpay(pay(1))
	require.Equal(t, int64(5000), e.getPO(t, po.Id).PaidAmount)
}

// Tutup buku: a payment dated inside the closed period is refused, so a
// closed month's cash cannot change from the purchasing side either.
// acceptance: FIN-15
func TestPayPurchase_RefusedInsideClosedPeriod(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	supID := e.seedSupplier(t, "SUP-PPC", "Pay supplier closed")
	prodID := e.seedProduct(t, "ppc-sku", "PPC product", 1000)
	po := e.createPO(t, supID, prodID, 10, 1000)
	e.sendPO(t, po.Id) // a draft cannot be paid (card BF2)
	now := time.Now()
	closed := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.Local).AddDate(0, 0, -3)
	require.NoError(t, e.db.Model(&model.FinanceBooks{}).Where("id = 1").
		Update("closed_through", closed.Format("2006-01-02")).Error)

	_, err := e.payments.PayPurchase(e.ctx, connect.NewRequest(&purchasingifacev1.PayPurchaseRequest{
		PurchaseOrderId: po.Id, Amount: 1000, PaidOn: closed.Add(time.Hour).Unix()}))
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
	require.Contains(t, err.Error(), "finance.period_closed")
	// The refusal names the last closed day and the date refused (card E4).
	pc, ok := errs.Detail[*financeifacev1.FinanceServiceErr](err)
	require.True(t, ok)
	require.Equal(t, closed.Unix(), pc.GetPeriodClosed().GetClosedThroughUnix())
	require.Equal(t, closed.Add(time.Hour).Unix(), pc.GetPeriodClosed().GetDateUnix())

	_, err = e.payments.PayPurchase(e.ctx, connect.NewRequest(&purchasingifacev1.PayPurchaseRequest{
		PurchaseOrderId: po.Id, Amount: 1000, PaidOn: closed.AddDate(0, 0, 1).Add(time.Hour).Unix()}))
	require.NoError(t, err)
}
