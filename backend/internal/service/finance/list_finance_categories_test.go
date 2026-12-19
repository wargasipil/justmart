package finance_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

// acceptance: FIN-7
func TestListFinanceCategories_SeededDefaultsAndFilters(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	resp, err := e.svc.ListFinanceCategories(e.ctx, connect.NewRequest(&pb.ListFinanceCategoriesRequest{
		Kind: pb.CategoryKind_CATEGORY_KIND_EXPENSE}))
	require.NoError(t, err)
	var names []string
	for _, c := range resp.Msg.Categories {
		names = append(names, c.Name)
	}
	// "Kas keluar laci" is migration 00078's (a shift's kas keluar, card R4).
	require.ElementsMatch(t, []string{"Listrik & air", "Gaji", "Sewa", "Transport", "Perlengkapan", "Lain-lain", "Kas keluar laci"}, names)
	require.Equal(t, int32(7), resp.Msg.Total)

	// Paging keeps the total; query narrows; archived only on request.
	page, err := e.svc.ListFinanceCategories(e.ctx, connect.NewRequest(&pb.ListFinanceCategoriesRequest{
		Kind: pb.CategoryKind_CATEGORY_KIND_EXPENSE, Limit: 2, Offset: 2}))
	require.NoError(t, err)
	require.Len(t, page.Msg.Categories, 2)
	require.Equal(t, int32(7), page.Msg.Total)

	q, err := e.svc.ListFinanceCategories(e.ctx, connect.NewRequest(&pb.ListFinanceCategoriesRequest{Query: "sew"}))
	require.NoError(t, err)
	require.Equal(t, int32(1), q.Msg.Total)

	_, err = e.svc.ArchiveFinanceCategory(e.ctx, connect.NewRequest(&pb.ArchiveFinanceCategoryRequest{Id: q.Msg.Categories[0].Id}))
	require.NoError(t, err)
	all, err := e.svc.ListFinanceCategories(e.ctx, connect.NewRequest(&pb.ListFinanceCategoriesRequest{}))
	require.NoError(t, err)
	require.Equal(t, int32(8), all.Msg.Total, "6 expense + 2 income active")
	all, err = e.svc.ListFinanceCategories(e.ctx, connect.NewRequest(&pb.ListFinanceCategoriesRequest{IncludeArchived: true}))
	require.NoError(t, err)
	require.Equal(t, int32(9), all.Msg.Total)
}
