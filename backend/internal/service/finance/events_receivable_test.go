package finance_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/finance"
)

// seedSalePayment inserts a payment received on a sale (the credit-sale flow
// itself is the sale package's business; here only the ids matter).
func seedSalePayment(t *testing.T, db *gorm.DB, saleID, userID, accountID string, amount int64) string {
	t.Helper()
	p := model.SalePayment{SaleID: saleID, Amount: amount, AccountID: &accountID, PaidAt: time.Now(), UserID: userID}
	require.NoError(t, db.Create(&p).Error)
	return p.ID
}

// acceptance: CREDIT-8
func TestEvents_SalePaymentReceivedPostsAReceivable(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	reg := e.registry()
	bca := e.bank(t, "BCA", 0)
	wh := e.defaultWarehouse(t)
	saleID := seedCompletedSale(t, e.db, e.ownerID, wh, 50_000)
	pay1 := seedSalePayment(t, e.db, saleID, e.ownerID, bca.Id, 20_000)
	pay2 := seedSalePayment(t, e.db, saleID, e.ownerID, bca.Id, 5_000)
	paidAt := time.Now().Add(-2 * time.Hour).Unix()

	apply := func(id int64) {
		t.Helper()
		_, err := reg.Apply(context.Background(), e.db, finance.SubscriberName, id)
		require.NoError(t, err)
	}
	id1 := enqueue(t, e.db, events.TopicSalePaymentReceived, events.SalePaymentReceived{
		SalePaymentID: pay1, SaleID: saleID, WarehouseID: wh, AccountID: bca.Id, Amount: 20_000, OccurredAt: paidAt})
	apply(id1)
	apply(id1) // redelivered: applied once
	// A second outbox row for the same payment (a bug upstream) still posts once.
	apply(enqueue(t, e.db, events.TopicSalePaymentReceived, events.SalePaymentReceived{
		SalePaymentID: pay1, SaleID: saleID, WarehouseID: wh, AccountID: bca.Id, Amount: 20_000, OccurredAt: paidAt}))
	// A second payment on the same sale is its own entry.
	apply(enqueue(t, e.db, events.TopicSalePaymentReceived, events.SalePaymentReceived{
		SalePaymentID: pay2, SaleID: saleID, WarehouseID: wh, AccountID: bca.Id, Amount: 5_000, OccurredAt: paidAt}))

	es := e.entries(t, bca.Id) // newest first
	require.Len(t, es, 3, "the opening balance row + two receivables")
	r := es[1]
	require.Equal(t, pb.EntryKind_ENTRY_KIND_RECEIVABLE, r.Kind)
	require.Equal(t, int64(20_000), r.Amount)
	require.Equal(t, paidAt, r.OccurredAt, "the day the customer paid")
	require.Equal(t, saleID, r.SaleId)
	require.Equal(t, pay1, r.SalePaymentId)
	require.Equal(t, "INV-TEST-1", r.SaleNo)
	require.Empty(t, r.ActorId, "posted from an event")
	require.Equal(t, int64(25_000), e.get(t, bca.Id).Balance)
	e.requireBalanced(t, bca.Id)

	// The report shows it in its own column.
	rep, err := e.svc.GetFinanceReport(e.ctx, connect.NewRequest(&pb.GetFinanceReportRequest{
		FromUnix: daysAgo(1), ToUnix: time.Now().Add(time.Hour).Unix()}))
	require.NoError(t, err)
	require.Equal(t, int64(25_000), rep.Msg.Total.Receivables)
	require.Zero(t, rep.Msg.Total.Sales)
	require.Equal(t, int64(25_000), rep.Msg.Total.Change)

	// A receivable is undone by refunding its sale, not by "Batalkan transaksi".
	_, err = e.svc.ReverseEntry(e.ctx, connect.NewRequest(&pb.ReverseEntryRequest{EntryId: r.Id, Note: "salah"}))
	requireToken(t, err, connect.CodeFailedPrecondition, "finance.entry_not_reversible")
}

// acceptance: CREDIT-10
func TestEvents_CreditSaleRefundPaysEachPartBackWhereItCameIn(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	reg := e.registry()
	kas := e.cash(t, "Kas", 0)
	bca := e.bank(t, "BCA", 0)
	wh := e.defaultWarehouse(t)
	saleID := seedCompletedSale(t, e.db, e.ownerID, wh, 40_000)
	pay := seedSalePayment(t, e.db, saleID, e.ownerID, bca.Id, 12_000)
	now := time.Now().Unix()
	apply := func(id int64) {
		t.Helper()
		_, err := reg.Apply(context.Background(), e.db, finance.SubscriberName, id)
		require.NoError(t, err)
	}
	apply(enqueue(t, e.db, events.TopicSaleCompleted, events.SaleCompleted{
		SaleID: saleID, WarehouseID: wh, PaymentSource: "CASH", AccountID: kas.Id, Amount: 5_000, OccurredAt: now}))
	apply(enqueue(t, e.db, events.TopicSalePaymentReceived, events.SalePaymentReceived{
		SalePaymentID: pay, SaleID: saleID, WarehouseID: wh, AccountID: bca.Id, Amount: 12_000, OccurredAt: now}))

	refund := enqueue(t, e.db, events.TopicSaleRefunded, events.SaleRefunded{
		SaleID: saleID, WarehouseID: wh, PaymentSource: "CASH", AccountID: kas.Id, Amount: 5_000, OccurredAt: now,
		Payments: []events.SalePaymentRefunded{{SalePaymentID: pay, AccountID: bca.Id, Amount: 12_000}}})
	apply(refund)
	apply(refund)

	require.Zero(t, e.get(t, kas.Id).Balance)
	require.Zero(t, e.get(t, bca.Id).Balance)
	back := e.entries(t, bca.Id)[0]
	require.Equal(t, pb.EntryKind_ENTRY_KIND_SALE_REFUND, back.Kind)
	require.Equal(t, int64(-12_000), back.Amount)
	require.Equal(t, pay, back.SalePaymentId)
	require.Len(t, e.entries(t, kas.Id), 3, "opening, down payment in, down payment back")
	e.requireBalanced(t, kas.Id)
	e.requireBalanced(t, bca.Id)
}
