package finance_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

// acceptance: FIN-9
func TestArchiveFinanceCategory_KeepsEntriesHidesFromPicker(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas", 0)
	e.expense(t, kas.Id, 5_000)

	resp, err := e.svc.ArchiveFinanceCategory(e.ctx, connect.NewRequest(&pb.ArchiveFinanceCategoryRequest{Id: e.expenseCat(t)}))
	require.NoError(t, err)
	require.False(t, resp.Msg.Category.Active)
	require.Equal(t, "Listrik & air", e.entries(t, kas.Id)[0].CategoryName, "the entry keeps its category")

	list, err := e.svc.ListFinanceCategories(e.ctx, connect.NewRequest(&pb.ListFinanceCategoriesRequest{Query: "Listrik"}))
	require.NoError(t, err)
	require.Zero(t, list.Msg.Total)

	_, err = e.svc.ArchiveFinanceCategory(e.ctx, connect.NewRequest(&pb.ArchiveFinanceCategoryRequest{Id: ""}))
	requireToken(t, err, connect.CodeNotFound, "finance.category_not_found")
}
