package sale_test

import (
	"encoding/json"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/model"
)

// Keuangan hook: CompleteSale and RefundSale write their money event in their
// own transaction (event_outbox), naming the account the warehouse sends that
// payment source to.

func lastEvent(t *testing.T, db *gorm.DB, topic string, into any) {
	t.Helper()
	var row events.Outbox
	require.NoError(t, db.Where("topic = ?", topic).Order("id DESC").First(&row).Error)
	require.NoError(t, json.Unmarshal([]byte(row.Payload), into))
}

func countEvents(t *testing.T, db *gorm.DB, topic string) int64 {
	t.Helper()
	var n int64
	require.NoError(t, db.Model(&events.Outbox{}).Where("topic = ?", topic).Count(&n).Error)
	return n
}

// seedTakingsAccount creates a financial account and makes it MAIN's account
// for paymentColumn (cash_account_id / non_cash_account_id).
func seedTakingsAccount(t *testing.T, db *gorm.DB, ownerID, name, paymentColumn string) string {
	t.Helper()
	acc := model.FinancialAccount{Type: "CASH", Name: name, Status: "ACTIVE", CreatedBy: ownerID}
	require.NoError(t, db.Create(&acc).Error)
	require.NoError(t, db.Model(&model.Warehouse{}).Where("id = ?", mainWarehouseID).Update(paymentColumn, acc.ID).Error)
	return acc.ID
}

func TestCompleteSale_EnqueuesTakingsEvent(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	kas := seedTakingsAccount(t, db, ownerID, "Kas", "cash_account_id")
	productID := seedProduct(t, db, "ev-1", "Teh", 2500)
	seedStock(t, db, productID, ownerID, 20)
	saleID := startDraft(t, svc, ctx)
	_, err := svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: saleID, ProductId: productID, Qty: 2}))
	require.NoError(t, err)
	resp, err := svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{
		SaleId: saleID, PaymentSource: posifacev1.PaymentSource_PAYMENT_SOURCE_CASH, PaidAmount: 10_000}))
	require.NoError(t, err)

	var ev events.SaleCompleted
	lastEvent(t, db, events.TopicSaleCompleted, &ev)
	require.Equal(t, saleID, ev.SaleID)
	require.Equal(t, kas, ev.AccountID)
	require.Equal(t, "CASH", ev.PaymentSource)
	require.Equal(t, mainWarehouseID, ev.WarehouseID)
	require.Equal(t, int64(5_000), ev.Amount, "the total, not the 10_000 handed over")
	require.Equal(t, resp.Msg.Sale.CompletedAt, ev.OccurredAt)
}

func TestCompleteSale_NoAccountForThatSource(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	seedTakingsAccount(t, db, ownerID, "Kas", "cash_account_id") // cash only
	productID := seedProduct(t, db, "ev-2", "Kopi", 3000)
	seedStock(t, db, productID, ownerID, 20)
	saleID := startDraft(t, svc, ctx)
	_, err := svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: saleID, ProductId: productID, Qty: 1}))
	require.NoError(t, err)
	_, err = svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{
		SaleId: saleID, PaymentSource: posifacev1.PaymentSource_PAYMENT_SOURCE_NON_CASH}))
	require.NoError(t, err)
	var ev events.SaleCompleted
	lastEvent(t, db, events.TopicSaleCompleted, &ev)
	require.Empty(t, ev.AccountID, "no non-cash account set up: the event says so")
}

func TestCompleteSale_FailedSaleWritesNoEvent(t *testing.T) {
	t.Parallel()
	svc, ctx, db, _ := newSaleSvc(t)
	productID := seedProduct(t, db, "ev-3", "Gula", 3000) // no stock
	saleID := startDraft(t, svc, ctx)
	_, err := svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: saleID, ProductId: productID, Qty: 1}))
	if err == nil {
		_, err = svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{
			SaleId: saleID, PaymentSource: posifacev1.PaymentSource_PAYMENT_SOURCE_NON_CASH}))
	}
	require.Error(t, err)
	require.Zero(t, countEvents(t, db, events.TopicSaleCompleted))
}

func TestRefundSale_EnqueuesRefundEvent(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	qris := seedTakingsAccount(t, db, ownerID, "QRIS", "non_cash_account_id")
	productID := seedProduct(t, db, "ev-4", "Susu", 4000)
	seedStock(t, db, productID, ownerID, 20)
	saleID := startDraft(t, svc, ctx)
	_, err := svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: saleID, ProductId: productID, Qty: 3}))
	require.NoError(t, err)
	_, err = svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{
		SaleId: saleID, PaymentSource: posifacev1.PaymentSource_PAYMENT_SOURCE_NON_CASH}))
	require.NoError(t, err)
	_, err = svc.RefundSale(ctx, connect.NewRequest(&posifacev1.RefundSaleRequest{SaleId: saleID, Reason: "rusak", Restock: true}))
	require.NoError(t, err)

	var ev events.SaleRefunded
	lastEvent(t, db, events.TopicSaleRefunded, &ev)
	require.Equal(t, saleID, ev.SaleID)
	require.Equal(t, qris, ev.AccountID)
	require.Equal(t, int64(12_000), ev.Amount)
	require.Equal(t, "NON_CASH", ev.PaymentSource)
}
