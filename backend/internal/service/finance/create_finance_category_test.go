package finance_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

// acceptance: FIN-8
func TestCreateFinanceCategory_NewAndTaken(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	resp, err := e.svc.CreateFinanceCategory(e.ctx, connect.NewRequest(&pb.CreateFinanceCategoryRequest{
		Kind: pb.CategoryKind_CATEGORY_KIND_EXPENSE, Name: "  Internet  "}))
	require.NoError(t, err)
	require.Equal(t, "Internet", resp.Msg.Category.Name)
	require.Equal(t, pb.CategoryKind_CATEGORY_KIND_EXPENSE, resp.Msg.Category.Kind)
	require.True(t, resp.Msg.Category.Active)

	_, err = e.svc.CreateFinanceCategory(e.ctx, connect.NewRequest(&pb.CreateFinanceCategoryRequest{
		Kind: pb.CategoryKind_CATEGORY_KIND_EXPENSE, Name: "GAJI"}))
	requireToken(t, err, connect.CodeAlreadyExists, "finance.category_name_taken")

	// The same name in the other list is fine.
	_, err = e.svc.CreateFinanceCategory(e.ctx, connect.NewRequest(&pb.CreateFinanceCategoryRequest{
		Kind: pb.CategoryKind_CATEGORY_KIND_INCOME, Name: "Internet"}))
	require.NoError(t, err)

	_, err = e.svc.CreateFinanceCategory(e.ctx, connect.NewRequest(&pb.CreateFinanceCategoryRequest{Name: "x"}))
	requireToken(t, err, connect.CodeInvalidArgument, "finance.category_kind_required")
	_, err = e.svc.CreateFinanceCategory(e.ctx, connect.NewRequest(&pb.CreateFinanceCategoryRequest{
		Kind: pb.CategoryKind_CATEGORY_KIND_INCOME}))
	requireToken(t, err, connect.CodeInvalidArgument, "finance.name_required")
}
