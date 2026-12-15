package finance_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

func TestReconcileAccount_BooksMatch(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas", 75_000)
	resp, err := e.svc.ReconcileAccount(e.ctx, connect.NewRequest(&pb.ReconcileAccountRequest{AccountId: kas.Id, ActualBalance: 75_000}))
	require.NoError(t, err)
	require.Zero(t, resp.Msg.Difference)
	require.Nil(t, resp.Msg.Entry)
	require.NotZero(t, resp.Msg.Account.ReconciledAt)
	require.Len(t, e.entries(t, kas.Id), 1, "no adjustment when the books match")
}

func TestReconcileAccount_DifferencePostsAdjustment(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas", 75_000)

	_, err := e.svc.ReconcileAccount(e.ctx, connect.NewRequest(&pb.ReconcileAccountRequest{AccountId: kas.Id, ActualBalance: 70_000}))
	requireToken(t, err, connect.CodeInvalidArgument, "finance.note_required")

	resp, err := e.svc.ReconcileAccount(e.ctx, connect.NewRequest(&pb.ReconcileAccountRequest{
		AccountId: kas.Id, ActualBalance: 70_000, Note: "uang kembalian salah"}))
	require.NoError(t, err)
	require.Equal(t, int64(-5_000), resp.Msg.Difference)
	require.Equal(t, pb.EntryKind_ENTRY_KIND_ADJUSTMENT, resp.Msg.Entry.Kind)
	require.Equal(t, int64(70_000), resp.Msg.Account.Balance)
	e.requireBalanced(t, kas.Id)
}

// acceptance: FIN-10
func TestReconcileAccount_AsOfAPastMomentBooksThere(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	bca := e.create(t, &pb.CreateAccountRequest{Type: pb.AccountType_ACCOUNT_TYPE_BANK, Name: "BCA",
		AccountNumber: "123", OpeningBalance: 100_000, OpeningOn: daysAgo(5)})
	stmt := daysAgo(2) + 12*3600
	// Money that moved after the statement does not count against it.
	_, err := e.svc.RecordIncome(e.ctx, connect.NewRequest(&pb.RecordIncomeRequest{
		AccountId: bca.Id, Amount: 50_000, CategoryId: e.incomeCat(t)}))
	require.NoError(t, err)

	resp, err := e.svc.ReconcileAccount(e.ctx, connect.NewRequest(&pb.ReconcileAccountRequest{
		AccountId: bca.Id, ActualBalance: 97_500, Note: "biaya admin", StatementAt: stmt}))
	require.NoError(t, err)
	require.Equal(t, int64(-2_500), resp.Msg.Difference)
	r := resp.Msg.Reconciliation
	require.Equal(t, int64(100_000), r.BookBalance, "the balance at the statement, not now")
	require.True(t, r.Booked)
	require.Equal(t, resp.Msg.Entry.Id, r.EntryId)
	require.Equal(t, stmt, resp.Msg.Entry.OccurredAt, "the adjustment is dated at the statement")
	require.Equal(t, int64(147_500), e.get(t, bca.Id).Balance)
	require.Equal(t, stmt, e.get(t, bca.Id).ReconciledAt)
	e.requireBalanced(t, bca.Id)
}

// acceptance: FIN-11
func TestReconcileAccount_RecordOnlyMovesNoMoney(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	bca := e.bank(t, "BCA", 100_000)
	resp, err := e.svc.ReconcileAccount(e.ctx, connect.NewRequest(&pb.ReconcileAccountRequest{
		AccountId: bca.Id, ActualBalance: 90_000, Note: "transfer belum masuk", RecordOnly: true}))
	require.NoError(t, err)
	require.Equal(t, int64(-10_000), resp.Msg.Difference)
	require.Nil(t, resp.Msg.Entry)
	require.False(t, resp.Msg.Reconciliation.Booked)
	require.Equal(t, int64(100_000), e.get(t, bca.Id).Balance)
	require.Len(t, e.entries(t, bca.Id), 1)
}

// acceptance: FIN-12
func TestReconcileAccount_CashCountIsTheActualBalance(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas", 250_000)
	count := []*pb.CashCountLine{{Denomination: 100_000, Count: 2}, {Denomination: 20_000, Count: 2}, {Denomination: 500, Count: 10}}
	resp, err := e.svc.ReconcileAccount(e.ctx, connect.NewRequest(&pb.ReconcileAccountRequest{
		AccountId: kas.Id, CashCount: count, Note: "kurang kembalian"}))
	require.NoError(t, err)
	r := resp.Msg.Reconciliation
	require.Equal(t, int64(245_000), r.ActualBalance)
	require.Equal(t, int64(-5_000), r.Difference)
	require.Len(t, r.CashCount, 3)
	require.Equal(t, int64(20_000), r.CashCount[1].Denomination)

	hist, err := e.svc.ListReconciliations(e.ctx, connect.NewRequest(&pb.ListReconciliationsRequest{AccountId: kas.Id}))
	require.NoError(t, err)
	require.Len(t, hist.Msg.Reconciliations[0].CashCount, 3, "the count is stored with the row")

	// A count that disagrees with a typed balance, a bad line, or a bank account: refused.
	_, err = e.svc.ReconcileAccount(e.ctx, connect.NewRequest(&pb.ReconcileAccountRequest{
		AccountId: kas.Id, CashCount: count, ActualBalance: 1}))
	requireToken(t, err, connect.CodeInvalidArgument, "finance.cash_count_mismatch")
	_, err = e.svc.ReconcileAccount(e.ctx, connect.NewRequest(&pb.ReconcileAccountRequest{
		AccountId: kas.Id, CashCount: []*pb.CashCountLine{{Denomination: 0, Count: 1}}}))
	requireToken(t, err, connect.CodeInvalidArgument, "finance.cash_count_invalid")
	bca := e.bank(t, "BCA", 0)
	_, err = e.svc.ReconcileAccount(e.ctx, connect.NewRequest(&pb.ReconcileAccountRequest{
		AccountId: bca.Id, CashCount: count, Note: "x"}))
	requireToken(t, err, connect.CodeInvalidArgument, "finance.cash_count_cash_only")
}
