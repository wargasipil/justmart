package finance_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

// acceptance: FIN-9
func TestRestoreFinanceCategory_BackOnPicker(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := e.expenseCat(t)
	_, err := e.svc.ArchiveFinanceCategory(e.ctx, connect.NewRequest(&pb.ArchiveFinanceCategoryRequest{Id: id}))
	require.NoError(t, err)
	resp, err := e.svc.RestoreFinanceCategory(e.ctx, connect.NewRequest(&pb.RestoreFinanceCategoryRequest{Id: id}))
	require.NoError(t, err)
	require.True(t, resp.Msg.Category.Active)

	kas := e.cash(t, "Kas", 0)
	e.expense(t, kas.Id, 1_000) // usable again

	_, err = e.svc.RestoreFinanceCategory(e.ctx, connect.NewRequest(&pb.RestoreFinanceCategoryRequest{Id: "00000000-0000-4000-8000-000000000999"}))
	requireToken(t, err, connect.CodeNotFound, "finance.category_not_found")
}
