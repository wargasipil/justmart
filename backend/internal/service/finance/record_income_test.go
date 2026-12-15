package finance_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

// acceptance: FIN-3
func TestRecordIncome_PostsInWithCategory(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	bca := e.bank(t, "BCA", 0)

	resp, err := e.svc.RecordIncome(e.ctx, connect.NewRequest(&pb.RecordIncomeRequest{
		AccountId: bca.Id, Amount: 75_000, CategoryId: e.incomeCat(t), Note: "bunga", Counterparty: "Bank",
	}))
	require.NoError(t, err)
	require.Equal(t, pb.EntryKind_ENTRY_KIND_INCOME, resp.Msg.Entry.Kind)
	require.Equal(t, int64(75_000), resp.Msg.Entry.Amount)
	require.Equal(t, "Lain-lain", resp.Msg.Entry.CategoryName)
	require.Equal(t, int64(75_000), e.get(t, bca.Id).Balance)
	e.requireBalanced(t, bca.Id)
}

// acceptance: FIN-4
func TestRecordIncome_ExpenseCategoryAndFutureRefused(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	bca := e.bank(t, "BCA", 0)
	_, err := e.svc.RecordIncome(e.ctx, connect.NewRequest(&pb.RecordIncomeRequest{
		AccountId: bca.Id, Amount: 1, CategoryId: e.expenseCat(t)}))
	requireToken(t, err, connect.CodeInvalidArgument, "finance.category_kind_mismatch")
	_, err = e.svc.RecordIncome(e.ctx, connect.NewRequest(&pb.RecordIncomeRequest{
		AccountId: bca.Id, Amount: 1, CategoryId: e.incomeCat(t), OccurredOn: daysAgo(-2)}))
	requireToken(t, err, connect.CodeInvalidArgument, "finance.date_in_future")
}
