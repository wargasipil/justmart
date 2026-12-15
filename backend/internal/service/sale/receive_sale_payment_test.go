package sale_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/servicetest"
)

// acceptance: CREDIT-6
func TestReceiveSalePayment_PartialPaymentsPostThroughKeuangan(t *testing.T) {
	t.Parallel()
	f := newCreditFixture(t)
	bca := f.bank(t, "BCA")
	sale := f.credit(t, 5, f.customer, 30, 10_000) // total 50_000, owes 40_000

	// Into the warehouse's cash takings account (no account picked).
	got, err := f.receive(t, &posifacev1.ReceiveSalePaymentRequest{SaleId: sale.Id, Amount: 15_000, PaymentSource: cash, Note: "cicilan 1"})
	require.NoError(t, err)
	require.Equal(t, int64(25_000), got.SettledAmount)
	require.Equal(t, int64(25_000), got.Outstanding)
	require.Equal(t, posifacev1.SalePaymentStatus_SALE_PAYMENT_STATUS_UNPAID, got.PaymentStatus)
	require.Len(t, got.Payments, 1)
	require.Equal(t, f.kas, got.Payments[0].AccountId)
	require.Equal(t, cash, got.Payments[0].PaymentSource)
	require.Equal(t, "cicilan 1", got.Payments[0].Note)

	var ev events.SalePaymentReceived
	lastEvent(t, f.db, events.TopicSalePaymentReceived, &ev)
	require.Equal(t, sale.Id, ev.SaleID)
	require.Equal(t, got.Payments[0].Id, ev.SalePaymentID)
	require.Equal(t, f.kas, ev.AccountID)
	require.Equal(t, int64(15_000), ev.Amount)

	// Into a picked bank account.
	got, err = f.receive(t, &posifacev1.ReceiveSalePaymentRequest{SaleId: sale.Id, Amount: 5_000, AccountId: bca})
	require.NoError(t, err)
	require.Equal(t, int64(20_000), got.Outstanding)
	require.Len(t, got.Payments, 2)

	// More than is owed.
	_, err = f.receive(t, &posifacev1.ReceiveSalePaymentRequest{SaleId: sale.Id, Amount: 20_001, AccountId: bca})
	requireToken(t, err, connect.CodeFailedPrecondition, "sale.overpay")

	f.applyFinance(t)
	require.Equal(t, int64(25_000), f.balance(t, f.kas), "down payment + first payment")
	require.Equal(t, int64(5_000), f.balance(t, bca))
	kasEntries := f.entries(t, f.kas)
	require.Len(t, kasEntries, 2)
	require.Equal(t, "SALE", kasEntries[0].Kind)
	require.Equal(t, "RECEIVABLE", kasEntries[1].Kind)
	require.Equal(t, got.Payments[0].Id, *kasEntries[1].SalePaymentID)

	// Applying again (redelivery) posts nothing more.
	f.applyFinance(t)
	require.Len(t, f.entries(t, f.kas), 2)
	require.Len(t, f.entries(t, bca), 1)

	// The rest, then nothing is owed.
	got, err = f.receive(t, &posifacev1.ReceiveSalePaymentRequest{SaleId: sale.Id, Amount: 20_000, AccountId: bca})
	require.NoError(t, err)
	require.Equal(t, posifacev1.SalePaymentStatus_SALE_PAYMENT_STATUS_PAID, got.PaymentStatus)
	_, err = f.receive(t, &posifacev1.ReceiveSalePaymentRequest{SaleId: sale.Id, Amount: 1, AccountId: bca})
	requireToken(t, err, connect.CodeFailedPrecondition, "sale.already_settled")
}

// acceptance: CREDIT-6
func TestReceiveSalePayment_CashierAtTheTill(t *testing.T) {
	t.Parallel()
	f := newCreditFixture(t)
	sale := f.credit(t, 1, f.customer, 7, 0)
	cashierID := seedCashier(t, f.db, "kasir-credit@example.com")
	ctx := servicetest.CtxAs(f.ctx, "CASHIER", cashierID)
	resp, err := f.svc.ReceiveSalePayment(ctx, connect.NewRequest(&posifacev1.ReceiveSalePaymentRequest{
		SaleId: sale.Id, Amount: 10_000, PaymentSource: cash}))
	require.NoError(t, err, "any cashier takes a customer's payment, not only the one who sold")
	require.Equal(t, cashierID, resp.Msg.Sale.Payments[0].UserId)
}

// acceptance: CREDIT-7
func TestReceiveSalePayment_Refusals(t *testing.T) {
	t.Parallel()
	f := newCreditFixture(t)
	credit := f.credit(t, 2, f.customer, 7, 0)
	paidAtTill := f.cashSale(t, 1, "")

	_, err := f.receive(t, &posifacev1.ReceiveSalePaymentRequest{SaleId: paidAtTill.Id, Amount: 1_000, PaymentSource: cash})
	requireToken(t, err, connect.CodeFailedPrecondition, "sale.not_credit_open")

	_, err = f.receive(t, &posifacev1.ReceiveSalePaymentRequest{SaleId: credit.Id, Amount: 0, PaymentSource: cash})
	requireToken(t, err, connect.CodeInvalidArgument, "sale.payment_amount_invalid")

	_, err = f.receive(t, &posifacev1.ReceiveSalePaymentRequest{SaleId: credit.Id, Amount: 1_000})
	requireToken(t, err, connect.CodeInvalidArgument, "sale.payment_destination_required")

	_, err = f.receive(t, &posifacev1.ReceiveSalePaymentRequest{SaleId: credit.Id, Amount: 1_000, PaymentSource: cash,
		PaidOn: time.Now().Add(48 * time.Hour).Unix()})
	requireToken(t, err, connect.CodeInvalidArgument, "sale.paid_on_future")

	_, err = f.receive(t, &posifacev1.ReceiveSalePaymentRequest{SaleId: credit.Id, Amount: 1_000, PaymentSource: cash,
		PaidOn: time.Now().AddDate(0, 0, -2).Unix()})
	requireToken(t, err, connect.CodeInvalidArgument, "sale.paid_on_before_sale")

	archived := model.FinancialAccount{Type: "CASH", Name: "Lama", Status: "ARCHIVED", CreatedBy: f.ownerID}
	require.NoError(t, f.db.Create(&archived).Error)
	_, err = f.receive(t, &posifacev1.ReceiveSalePaymentRequest{SaleId: credit.Id, Amount: 1_000, AccountId: archived.ID})
	requireToken(t, err, connect.CodeFailedPrecondition, "finance.account_archived")

	// Tutup buku: a payment dated inside the closed period is refused.
	f.backdate(t, credit.Id, 10)
	require.NoError(t, f.db.Model(&model.FinanceBooks{}).Where("id = 1").Update("closed_through", daysAgo(3)).Error)
	_, err = f.receive(t, &posifacev1.ReceiveSalePaymentRequest{SaleId: credit.Id, Amount: 1_000, PaymentSource: cash,
		PaidOn: time.Now().AddDate(0, 0, -5).Unix()})
	requireToken(t, err, connect.CodeFailedPrecondition, "finance.period_closed")

	_, err = f.receive(t, &posifacev1.ReceiveSalePaymentRequest{SaleId: "00000000-0000-4000-8000-000000000999", Amount: 1_000, PaymentSource: cash})
	requireToken(t, err, connect.CodeNotFound, "sale.not_found")

	require.Zero(t, countEvents(t, f.db, events.TopicSalePaymentReceived), "nothing was received")
	require.Equal(t, int64(20_000), f.get(t, credit.Id).Outstanding)
}

// acceptance: CREDIT-7
func TestReceiveSalePayment_OnTheSalesOwnDayBooksAtTheSale(t *testing.T) {
	t.Parallel()
	f := newCreditFixture(t)
	sale := f.credit(t, 1, f.customer, 7, 0)
	f.backdate(t, sale.Id, 2)
	var completedAt time.Time
	require.NoError(t, f.db.Model(&model.Sale{}).Where("id = ?", sale.Id).Select("completed_at").Scan(&completedAt).Error)
	c := completedAt.In(time.Local)
	midnight := time.Date(c.Year(), c.Month(), c.Day(), 0, 0, 0, 0, time.Local)

	got, err := f.receive(t, &posifacev1.ReceiveSalePaymentRequest{SaleId: sale.Id, Amount: 4_000, PaymentSource: cash,
		PaidOn: midnight.Unix()})
	require.NoError(t, err, "a form sends an earlier day as its midnight")
	require.Equal(t, completedAt.Unix(), got.Payments[0].PaidAt, "booked at the sale's moment, never before it")
}
