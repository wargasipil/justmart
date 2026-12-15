package finance_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

// acceptance: FIN-2
func TestRecordExpense_PostsOutWithCategory(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas", 500_000)

	resp, err := e.svc.RecordExpense(e.ctx, connect.NewRequest(&pb.RecordExpenseRequest{
		AccountId: kas.Id, Amount: 120_000, CategoryId: e.expenseCat(t), Note: "Tagihan Desember",
		Counterparty: "PLN", OccurredOn: daysAgo(2),
	}))
	require.NoError(t, err)
	en := resp.Msg.Entry
	require.Equal(t, pb.EntryKind_ENTRY_KIND_EXPENSE, en.Kind)
	require.Equal(t, int64(-120_000), en.Amount)
	require.Equal(t, "Listrik & air", en.CategoryName)
	require.Equal(t, "PLN", en.Counterparty)
	require.Equal(t, daysAgo(2), en.OccurredAt)
	require.Equal(t, int64(380_000), e.get(t, kas.Id).Balance)

	// The statement shows the category name too.
	require.Equal(t, "Listrik & air", e.entries(t, kas.Id)[0].CategoryName)
	e.requireBalanced(t, kas.Id)
}

// acceptance: FIN-4
func TestRecordExpense_Refusals(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas", 0)
	cases := []struct {
		name  string
		req   *pb.RecordExpenseRequest
		code  connect.Code
		token string
	}{
		{"no category", &pb.RecordExpenseRequest{AccountId: kas.Id, Amount: 1}, connect.CodeInvalidArgument, "finance.category_required"},
		{"income category", &pb.RecordExpenseRequest{AccountId: kas.Id, Amount: 1, CategoryId: e.incomeCat(t)},
			connect.CodeInvalidArgument, "finance.category_kind_mismatch"},
		{"zero", &pb.RecordExpenseRequest{AccountId: kas.Id, CategoryId: e.expenseCat(t)}, connect.CodeInvalidArgument, "finance.amount_invalid"},
		{"no account", &pb.RecordExpenseRequest{Amount: 1, CategoryId: e.expenseCat(t)}, connect.CodeNotFound, "finance.account_not_found"},
	}
	for _, c := range cases {
		_, err := e.svc.RecordExpense(e.ctx, connect.NewRequest(c.req))
		requireToken(t, err, c.code, c.token)
	}
	require.Len(t, e.entries(t, kas.Id), 1, "only the opening balance")
}

// acceptance: FIN-4
func TestRecordExpense_ArchivedCategoryRefused(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas", 0)
	cat := e.expenseCat(t)
	_, err := e.svc.ArchiveFinanceCategory(e.ctx, connect.NewRequest(&pb.ArchiveFinanceCategoryRequest{Id: cat}))
	require.NoError(t, err)
	_, err = e.svc.RecordExpense(e.ctx, connect.NewRequest(&pb.RecordExpenseRequest{AccountId: kas.Id, Amount: 1, CategoryId: cat}))
	requireToken(t, err, connect.CodeFailedPrecondition, "finance.category_archived")
}
