package finance_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

func TestGetFinanceReport_DailyRowsAddUp(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	// 10_000 opened 10 days ago: the opening balance of a range starting 3 days ago.
	kas := e.create(t, &pb.CreateAccountRequest{Type: pb.AccountType_ACCOUNT_TYPE_CASH, Name: "Kas", OpeningBalance: 10_000, OpeningOn: daysAgo(10)})
	bca := e.create(t, &pb.CreateAccountRequest{Type: pb.AccountType_ACCOUNT_TYPE_BANK, Name: "BCA", AccountNumber: "1", OpeningOn: daysAgo(10)})
	// 2 days ago (+ 1h past midnight, so it is clearly on that local day): capital in.
	_, err := e.svc.RecordCapital(e.ctx, connect.NewRequest(&pb.RecordCapitalRequest{
		AccountId: kas.Id, Direction: pb.CapitalDirection_CAPITAL_DIRECTION_IN, Amount: 5_000, OccurredOn: daysAgo(2) + 3600}))
	require.NoError(t, err)
	// Yesterday: transfer 3_000 kas -> bca (nets to 0 across both accounts).
	_, err = e.svc.TransferFunds(e.ctx, connect.NewRequest(&pb.TransferFundsRequest{
		FromAccountId: kas.Id, ToAccountId: bca.Id, Amount: 3_000, OccurredOn: daysAgo(1) + 7200}))
	require.NoError(t, err)

	from, to := daysAgo(3), daysAgo(0) // three whole local days, today excluded
	resp, err := e.svc.GetFinanceReport(e.ctx, connect.NewRequest(&pb.GetFinanceReportRequest{FromUnix: from, ToUnix: to}))
	require.NoError(t, err)
	rows := resp.Msg.Rows
	require.Len(t, rows, 3, "every day in the range, movement or not")
	require.Equal(t, time.Unix(from, 0).Format("2006-01-02"), rows[0].Period)
	require.Equal(t, int64(10_000), rows[0].OpeningBalance)
	require.Zero(t, rows[0].Change, "nothing moved 3 days ago")
	require.Equal(t, int64(5_000), rows[1].Capital)
	require.Equal(t, int64(15_000), rows[1].ClosingBalance)
	require.Zero(t, rows[2].Transfers, "both legs inside the report net to 0")
	require.Equal(t, int64(15_000), rows[2].ClosingBalance)
	for i := 1; i < len(rows); i++ {
		require.Equal(t, rows[i-1].ClosingBalance, rows[i].OpeningBalance)
	}
	require.Equal(t, int64(10_000), resp.Msg.Total.OpeningBalance)
	require.Equal(t, int64(15_000), resp.Msg.Total.ClosingBalance)

	// One account: the transfer shows as money out.
	only, err := e.svc.GetFinanceReport(e.ctx, connect.NewRequest(&pb.GetFinanceReportRequest{
		FromUnix: from, ToUnix: to, AccountIds: []string{kas.Id}}))
	require.NoError(t, err)
	require.Equal(t, int64(-3_000), only.Msg.Total.Transfers)
	require.Equal(t, int64(12_000), only.Msg.Total.ClosingBalance)
	require.Len(t, only.Msg.Accounts, 1)
	require.Equal(t, int64(12_000), only.Msg.Accounts[0].ClosingBalance)
	require.Equal(t, e.get(t, kas.Id).Balance, only.Msg.Accounts[0].ClosingBalance, "nothing after the range")
}

func TestGetFinanceReport_Monthly(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.create(t, &pb.CreateAccountRequest{Type: pb.AccountType_ACCOUNT_TYPE_CASH, Name: "Kas", OpeningBalance: 1_000, OpeningOn: daysAgo(1)})
	now := time.Now()
	from := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local).AddDate(0, -2, 0)
	to := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local).AddDate(0, 1, 0)
	resp, err := e.svc.GetFinanceReport(e.ctx, connect.NewRequest(&pb.GetFinanceReportRequest{
		FromUnix: from.Unix(), ToUnix: to.Unix(), Granularity: pb.ReportGranularity_REPORT_GRANULARITY_MONTH}))
	require.NoError(t, err)
	require.Len(t, resp.Msg.Rows, 3)
	require.Equal(t, now.Format("2006-01"), resp.Msg.Rows[2].Period)
	require.Equal(t, int64(1_000), resp.Msg.Total.ClosingBalance)
}

func TestGetFinanceReport_Range(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	_, err := e.svc.GetFinanceReport(e.ctx, connect.NewRequest(&pb.GetFinanceReportRequest{FromUnix: daysAgo(1), ToUnix: daysAgo(2)}))
	requireToken(t, err, connect.CodeInvalidArgument, "finance.range_invalid")
	_, err = e.svc.GetFinanceReport(e.ctx, connect.NewRequest(&pb.GetFinanceReportRequest{FromUnix: daysAgo(400), ToUnix: daysAgo(0)}))
	requireToken(t, err, connect.CodeInvalidArgument, "finance.range_too_long")
}

// acceptance: FIN-20
func TestGetFinanceReport_IncomeAndExpensesWithFeesAndReversals(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas", 100_000)
	bca := e.bank(t, "BCA", 0)
	_, err := e.svc.RecordIncome(e.ctx, connect.NewRequest(&pb.RecordIncomeRequest{
		AccountId: kas.Id, Amount: 20_000, CategoryId: e.incomeCat(t)}))
	require.NoError(t, err)
	exp := e.expense(t, kas.Id, 15_000)
	e.expense(t, kas.Id, 4_000)
	_, err = e.svc.ReverseEntry(e.ctx, connect.NewRequest(&pb.ReverseEntryRequest{EntryId: exp.Id, Note: "salah"}))
	require.NoError(t, err)
	_, err = e.svc.TransferFunds(e.ctx, connect.NewRequest(&pb.TransferFundsRequest{
		FromAccountId: kas.Id, ToAccountId: bca.Id, Amount: 10_000, Fee: 1_000}))
	require.NoError(t, err)

	resp, err := e.svc.GetFinanceReport(e.ctx, connect.NewRequest(&pb.GetFinanceReportRequest{
		FromUnix: daysAgo(0), ToUnix: daysAgo(-1)}))
	require.NoError(t, err)
	tot := resp.Msg.Total
	require.Equal(t, int64(20_000), tot.Income)
	require.Equal(t, int64(-5_000), tot.Expenses, "4.000 expense + 1.000 fee; the reversed one nets to 0")
	require.Equal(t, int64(0), tot.Transfers, "both legs inside the report")
	require.Equal(t, tot.OpeningBalance+tot.Change, tot.ClosingBalance)
	require.Equal(t, int64(115_000), tot.ClosingBalance)
}
