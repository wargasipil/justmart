package finance_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/errs"
)

// acceptance: FIN-14
func TestCloseBooks_RefusesHandPostingsInsideThePeriod(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas", 100_000)
	bca := e.bank(t, "BCA", 0)
	day := e.closeThrough(t, 3)

	books, err := e.svc.GetBooks(e.ctx, connect.NewRequest(&pb.GetBooksRequest{}))
	require.NoError(t, err)
	require.Equal(t, day, books.Msg.ClosedThrough)

	inside, outside := daysAgo(5), daysAgo(1)
	closed := func(err error) {
		requireToken(t, err, connect.CodeFailedPrecondition, "finance.period_closed")
		// The refusal names the last closed day (card E4).
		d, ok := errs.Detail[*pb.FinanceServiceErr](err)
		require.True(t, ok)
		require.Equal(t, daysAgo(3), d.GetPeriodClosed().GetClosedThroughUnix())
	}

	_, err = e.svc.CreateAccount(e.ctx, connect.NewRequest(&pb.CreateAccountRequest{
		Type: pb.AccountType_ACCOUNT_TYPE_CASH, Name: "Laci 2", OpeningOn: inside}))
	closed(err)
	_, err = e.svc.TransferFunds(e.ctx, connect.NewRequest(&pb.TransferFundsRequest{
		FromAccountId: kas.Id, ToAccountId: bca.Id, Amount: 1, OccurredOn: inside}))
	closed(err)
	_, err = e.svc.RecordCapital(e.ctx, connect.NewRequest(&pb.RecordCapitalRequest{
		AccountId: kas.Id, Direction: pb.CapitalDirection_CAPITAL_DIRECTION_OUT, Amount: 1, OccurredOn: inside}))
	closed(err)
	_, err = e.svc.RecordExpense(e.ctx, connect.NewRequest(&pb.RecordExpenseRequest{
		AccountId: kas.Id, Amount: 1, CategoryId: e.expenseCat(t), OccurredOn: inside}))
	closed(err)
	_, err = e.svc.RecordIncome(e.ctx, connect.NewRequest(&pb.RecordIncomeRequest{
		AccountId: kas.Id, Amount: 1, CategoryId: e.incomeCat(t), OccurredOn: inside}))
	closed(err)
	_, err = e.svc.ReconcileAccount(e.ctx, connect.NewRequest(&pb.ReconcileAccountRequest{
		AccountId: kas.Id, ActualBalance: 1, Note: "x", StatementAt: inside}))
	closed(err)

	// The last closed day itself is closed; the day after is open.
	lastClosed := daysAgo(3) + 3600
	_, err = e.svc.RecordIncome(e.ctx, connect.NewRequest(&pb.RecordIncomeRequest{
		AccountId: kas.Id, Amount: 1, CategoryId: e.incomeCat(t), OccurredOn: lastClosed}))
	closed(err)
	_, err = e.svc.RecordIncome(e.ctx, connect.NewRequest(&pb.RecordIncomeRequest{
		AccountId: kas.Id, Amount: 1, CategoryId: e.incomeCat(t), OccurredOn: outside}))
	require.NoError(t, err)
	require.Equal(t, int64(100_001), e.get(t, kas.Id).Balance)
}

// acceptance: FIN-16
func TestCloseBooks_OnlyForwardAndNeverToday(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	today := time.Now().Format("2006-01-02")
	_, err := e.svc.CloseBooks(e.ctx, connect.NewRequest(&pb.CloseBooksRequest{ClosedThrough: today}))
	requireToken(t, err, connect.CodeInvalidArgument, "finance.close_date_invalid")
	_, err = e.svc.CloseBooks(e.ctx, connect.NewRequest(&pb.CloseBooksRequest{ClosedThrough: "31-12-2026"}))
	requireToken(t, err, connect.CodeInvalidArgument, "finance.close_date_invalid")

	e.closeThrough(t, 5)
	_, err = e.svc.CloseBooks(e.ctx, connect.NewRequest(&pb.CloseBooksRequest{
		ClosedThrough: time.Unix(daysAgo(10), 0).Format("2006-01-02")}))
	requireToken(t, err, connect.CodeFailedPrecondition, "finance.books_already_closed")
	e.closeThrough(t, 2) // further forward is fine
}
