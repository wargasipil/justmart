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

// enqueue writes an outbox row the way a service does (its own transaction).
func enqueue(t *testing.T, db *gorm.DB, topic string, payload any) int64 {
	t.Helper()
	var id int64
	require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
		var err error
		id, err = events.Enqueue(tx, topic, payload)
		return err
	}))
	return id
}

func (e *env) registry() *events.Registry {
	reg := events.NewRegistry()
	e.svc.RegisterEventHandlers(reg)
	return reg
}

func TestEvents_SaleCompletedAndRefunded(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	reg := e.registry()
	kas := e.cash(t, "Kas", 0)
	wh := e.defaultWarehouse(t)
	saleID := seedCompletedSale(t, e.db, e.ownerID, wh, 42_000)
	completed := time.Now().Add(-time.Hour).Unix()

	id := enqueue(t, e.db, events.TopicSaleCompleted, events.SaleCompleted{
		SaleID: saleID, WarehouseID: wh, PaymentSource: "CASH", AccountID: kas.Id, Amount: 42_000, OccurredAt: completed})
	applied, err := reg.Apply(context.Background(), e.db, finance.SubscriberName, id)
	require.NoError(t, err)
	require.True(t, applied)

	// Delivered again (broker redelivery or relay republish): applied once.
	applied, err = reg.Apply(context.Background(), e.db, finance.SubscriberName, id)
	require.NoError(t, err)
	require.False(t, applied)

	es := e.entries(t, kas.Id)
	require.Len(t, es, 2)
	sale := es[0]
	require.Equal(t, pb.EntryKind_ENTRY_KIND_SALE, sale.Kind)
	require.Equal(t, int64(42_000), sale.Amount)
	require.Equal(t, completed, sale.OccurredAt, "the day the sale completed, not the day it was applied")
	require.Equal(t, saleID, sale.SaleId)
	require.Equal(t, "INV-TEST-1", sale.SaleNo)
	require.Empty(t, sale.ActorId, "posted from an event")

	// A second outbox row for the same sale (a bug upstream) still posts once.
	dup := enqueue(t, e.db, events.TopicSaleCompleted, events.SaleCompleted{
		SaleID: saleID, WarehouseID: wh, PaymentSource: "CASH", AccountID: kas.Id, Amount: 42_000, OccurredAt: completed})
	_, err = reg.Apply(context.Background(), e.db, finance.SubscriberName, dup)
	require.NoError(t, err)
	require.Len(t, e.entries(t, kas.Id), 2)

	rid := enqueue(t, e.db, events.TopicSaleRefunded, events.SaleRefunded{
		SaleID: saleID, WarehouseID: wh, PaymentSource: "CASH", AccountID: kas.Id, Amount: 42_000, OccurredAt: time.Now().Unix()})
	_, err = reg.Apply(context.Background(), e.db, finance.SubscriberName, rid)
	require.NoError(t, err)
	require.Equal(t, int64(0), e.get(t, kas.Id).Balance)
	require.Equal(t, pb.EntryKind_ENTRY_KIND_SALE_REFUND, e.entries(t, kas.Id)[0].Kind)
	e.requireBalanced(t, kas.Id)

	var done []events.Outbox
	require.NoError(t, e.db.Where("id IN ?", []int64{id, dup, rid}).Find(&done).Error)
	for _, o := range done {
		require.NotNil(t, o.DoneAt, "outbox #%d done once its only subscriber applied it", o.ID)
	}
}

func TestEvents_NoAccountSetUpPostsNothing(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	reg := e.registry()
	id := enqueue(t, e.db, events.TopicSaleCompleted, events.SaleCompleted{
		SaleID: "", WarehouseID: e.defaultWarehouse(t), PaymentSource: "NON_CASH", AccountID: "", Amount: 9_000, OccurredAt: time.Now().Unix()})
	applied, err := reg.Apply(context.Background(), e.db, finance.SubscriberName, id)
	require.NoError(t, err)
	require.True(t, applied, "claimed (so it is not redelivered forever), nothing posted")
	var n int64
	require.NoError(t, e.db.Model(&model.FinancialAccountEntry{}).Count(&n).Error)
	require.Zero(t, n)
}

func TestEvents_SupplierPayment(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	reg := e.registry()
	bca := e.bank(t, "BCA", 100_000)
	payID := seedSupplierPayment(t, e.db, e.ownerID, bca.Id, 30_000)
	id := enqueue(t, e.db, events.TopicSupplierPaymentRecorded, events.SupplierPaymentRecorded{
		PaymentID: payID, AccountID: bca.Id, Amount: 30_000, OccurredAt: time.Now().Unix()})
	_, err := reg.Apply(context.Background(), e.db, finance.SubscriberName, id)
	require.NoError(t, err)
	es := e.entries(t, bca.Id)
	require.Equal(t, pb.EntryKind_ENTRY_KIND_SUPPLIER_PAYMENT, es[0].Kind)
	require.Equal(t, int64(-30_000), es[0].Amount)
	require.Equal(t, "PO-TEST-1", es[0].PoNo)
	require.NotEmpty(t, es[0].PurchaseOrderId)
	require.Equal(t, int64(70_000), e.get(t, bca.Id).Balance)

	// An account archived after the payment was made still receives it.
	_, err = e.svc.TransferFunds(e.ctx, connect.NewRequest(&pb.TransferFundsRequest{
		FromAccountId: bca.Id, ToAccountId: e.cash(t, "Kas", 0).Id, Amount: 70_000}))
	require.NoError(t, err)
	_, err = e.svc.ArchiveAccount(e.ctx, connect.NewRequest(&pb.ArchiveAccountRequest{Id: bca.Id}))
	require.NoError(t, err)
	pay2 := seedSupplierPayment(t, e.db, e.ownerID, bca.Id, 1_000)
	id2 := enqueue(t, e.db, events.TopicSupplierPaymentRecorded, events.SupplierPaymentRecorded{
		PaymentID: pay2, AccountID: bca.Id, Amount: 1_000, OccurredAt: time.Now().Unix()})
	_, err = reg.Apply(context.Background(), e.db, finance.SubscriberName, id2)
	require.NoError(t, err)
	require.Equal(t, int64(-1_000), e.get(t, bca.Id).Balance)
}

// acceptance: FIN-19
func TestEvents_DatedInAClosedPeriodBookOnTheFirstOpenDay(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	reg := e.registry()
	kas := e.cash(t, "Kas", 0)
	wh := e.defaultWarehouse(t)
	saleID := seedCompletedSale(t, e.db, e.ownerID, wh, 42_000)
	e.closeThrough(t, 2)
	completed := daysAgo(4) + 3600

	id := enqueue(t, e.db, events.TopicSaleCompleted, events.SaleCompleted{
		SaleID: saleID, WarehouseID: wh, PaymentSource: "CASH", AccountID: kas.Id, Amount: 42_000, OccurredAt: completed})
	_, err := reg.Apply(context.Background(), e.db, finance.SubscriberName, id)
	require.NoError(t, err)

	sale := e.entries(t, kas.Id)[0]
	require.Equal(t, daysAgo(1), sale.OccurredAt, "the first open day")
	require.Equal(t, completed, sale.OriginalOccurredAt, "the day it really happened")
	require.Equal(t, int64(42_000), e.get(t, kas.Id).Balance)
}
