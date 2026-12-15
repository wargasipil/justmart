package finance_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

// acceptance: FIN-8
func TestUpdateFinanceCategory_RenameShowsOnEntries(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas", 0)
	e.expense(t, kas.Id, 5_000)
	id := e.expenseCat(t)

	resp, err := e.svc.UpdateFinanceCategory(e.ctx, connect.NewRequest(&pb.UpdateFinanceCategoryRequest{
		Id: id, Name: "Listrik, air & internet"}))
	require.NoError(t, err)
	require.Equal(t, "Listrik, air & internet", resp.Msg.Category.Name)
	require.Equal(t, "Listrik, air & internet", e.entries(t, kas.Id)[0].CategoryName)

	_, err = e.svc.UpdateFinanceCategory(e.ctx, connect.NewRequest(&pb.UpdateFinanceCategoryRequest{
		Id: id, Name: "sewa"}))
	requireToken(t, err, connect.CodeAlreadyExists, "finance.category_name_taken")
	_, err = e.svc.UpdateFinanceCategory(e.ctx, connect.NewRequest(&pb.UpdateFinanceCategoryRequest{Name: "x"}))
	requireToken(t, err, connect.CodeNotFound, "finance.category_not_found")
}
