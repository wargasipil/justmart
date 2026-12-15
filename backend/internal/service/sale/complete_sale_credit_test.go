package sale_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/model"
)

// acceptance: CREDIT-1
func TestCompleteSale_CreditTakesOnlyTheDownPayment(t *testing.T) {
	t.Parallel()
	f := newCreditFixture(t)
	sale := f.credit(t, 3, f.customer, 14, 5_000) // total 30_000

	require.True(t, sale.IsCredit)
	require.Equal(t, dateIn(14), sale.DueDate)
	require.Equal(t, int64(30_000), sale.Total)
	require.Equal(t, int64(5_000), sale.DownPayment)
	require.Equal(t, int64(5_000), sale.SettledAmount)
	require.Equal(t, int64(25_000), sale.Outstanding)
	require.Equal(t, posifacev1.SalePaymentStatus_SALE_PAYMENT_STATUS_UNPAID, sale.PaymentStatus)

	var ev events.SaleCompleted
	lastEvent(t, f.db, events.TopicSaleCompleted, &ev)
	require.Equal(t, int64(5_000), ev.Amount, "only the down payment is money taken")
	require.Equal(t, f.kas, ev.AccountID)

	f.applyFinance(t)
	require.Equal(t, int64(5_000), f.balance(t, f.kas))

	// Revenue is booked on completion (accrual): the order-history summary
	// counts the whole total, and shows what is still owed.
	sum, err := f.svc.GetSalesSummary(f.ctx, connect.NewRequest(&posifacev1.GetSalesSummaryRequest{}))
	require.NoError(t, err)
	require.Equal(t, int64(30_000), sum.Msg.Revenue)
	require.Equal(t, int64(25_000), sum.Msg.Outstanding)
}

// acceptance: CREDIT-1
func TestCompleteSale_CreditWithoutDownPaymentTakesNothing(t *testing.T) {
	t.Parallel()
	f := newCreditFixture(t)
	sale := f.credit(t, 2, f.customer, 7, 0)
	require.Equal(t, int64(20_000), sale.Outstanding)
	require.Equal(t, posifacev1.PaymentSource_PAYMENT_SOURCE_UNSPECIFIED, sale.PaymentSource,
		"no money taken, so no payment source is needed")
	f.applyFinance(t)
	require.Empty(t, f.entries(t, f.kas))
}

// acceptance: CREDIT-2
func TestCompleteSale_CreditNeedsACustomer(t *testing.T) {
	t.Parallel()
	f := newCreditFixture(t)
	id := f.draft(t, 1, "")
	_, err := f.svc.CompleteSale(f.ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{
		SaleId: id, IsCredit: true, DueDate: dateIn(7)}))
	requireToken(t, err, connect.CodeFailedPrecondition, "sale.credit_customer_required")
	require.Equal(t, posifacev1.SaleStatus_SALE_STATUS_DRAFT, f.get(t, id).Status, "the sale stays a draft")
}

// acceptance: CREDIT-3
func TestCompleteSale_CreditRefusals(t *testing.T) {
	t.Parallel()
	f := newCreditFixture(t)
	id := f.draft(t, 2, f.customer) // total 20_000
	try := func(r *posifacev1.CompleteSaleRequest) error {
		r.SaleId, r.IsCredit = id, true
		_, err := f.svc.CompleteSale(f.ctx, connect.NewRequest(r))
		return err
	}
	requireToken(t, try(&posifacev1.CompleteSaleRequest{}), connect.CodeInvalidArgument, "sale.credit_due_date_required")
	requireToken(t, try(&posifacev1.CompleteSaleRequest{DueDate: daysAgo(1)}), connect.CodeInvalidArgument, "sale.credit_due_date_past")
	requireToken(t, try(&posifacev1.CompleteSaleRequest{DueDate: "2026-13-40"}), connect.CodeInvalidArgument, "sale.credit_due_date_invalid")
	requireToken(t, try(&posifacev1.CompleteSaleRequest{DueDate: dateIn(7), DownPayment: 20_000, PaymentSource: cash, PaidAmount: 20_000}),
		connect.CodeInvalidArgument, "sale.credit_down_payment_invalid")
	requireToken(t, try(&posifacev1.CompleteSaleRequest{DueDate: dateIn(7), DownPayment: 5_000, PaymentSource: cash, PaidAmount: 4_000}),
		connect.CodeInvalidArgument, "sale.paid_too_low")
	_, err := f.svc.CompleteSale(f.ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{
		SaleId: id, IsCredit: true, DueDate: dateIn(7), DownPayment: 5_000}))
	require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err), "a down payment needs a payment source")
	require.Zero(t, countEvents(t, f.db, events.TopicSaleCompleted))

	// Due today is fine.
	err = try(&posifacev1.CompleteSaleRequest{DueDate: dateIn(0)})
	require.NoError(t, err)
}

// acceptance: CREDIT-4
func TestCompleteSale_PaymentStatusFollowsDueDateAndPayments(t *testing.T) {
	t.Parallel()
	f := newCreditFixture(t)
	cashSale := f.cashSale(t, 1, "")
	require.Equal(t, posifacev1.SalePaymentStatus_SALE_PAYMENT_STATUS_PAID, cashSale.PaymentStatus)
	require.Equal(t, int64(10_000), cashSale.SettledAmount)
	require.Zero(t, cashSale.Outstanding)

	sale := f.credit(t, 1, f.customer, 0, 0)
	require.Equal(t, posifacev1.SalePaymentStatus_SALE_PAYMENT_STATUS_UNPAID, sale.PaymentStatus, "not overdue on its due date")

	require.NoError(t, f.db.Model(&model.Sale{}).Where("id = ?", sale.Id).Update("due_date", daysAgo(1)).Error)
	require.Equal(t, posifacev1.SalePaymentStatus_SALE_PAYMENT_STATUS_OVERDUE, f.get(t, sale.Id).PaymentStatus)

	f.backdate(t, sale.Id, 3)
	paid, err := f.receive(t, &posifacev1.ReceiveSalePaymentRequest{SaleId: sale.Id, Amount: 10_000, PaymentSource: cash})
	require.NoError(t, err)
	require.Equal(t, posifacev1.SalePaymentStatus_SALE_PAYMENT_STATUS_PAID, paid.PaymentStatus)
	require.Zero(t, paid.Outstanding)
}
