package category_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
)

func names(cs []*inventoryifacev1.Category) []string {
	out := make([]string, 0, len(cs))
	for _, c := range cs {
		out = append(out, c.Name)
	}
	return out
}

func TestListCategories_ActiveByNameAndPaged(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	g := e.create(t, "Obat bebas", "")
	e.create(t, "Vitamin", g.Id)
	e.create(t, "Alat kesehatan", "")
	gone := e.create(t, "Arsip", "")
	e.archive(t, gone.Id)

	resp, err := e.svc.ListCategories(e.ctx, connect.NewRequest(&inventoryifacev1.ListCategoriesRequest{}))
	require.NoError(t, err)
	require.EqualValues(t, 3, resp.Msg.Total)
	require.Equal(t, []string{"Alat kesehatan", "Obat bebas", "Vitamin"}, names(resp.Msg.Categories))

	page, err := e.svc.ListCategories(e.ctx, connect.NewRequest(&inventoryifacev1.ListCategoriesRequest{Limit: 2, Offset: 2}))
	require.NoError(t, err)
	require.EqualValues(t, 3, page.Msg.Total, "total ignores paging")
	require.Equal(t, []string{"Vitamin"}, names(page.Msg.Categories))
}

func TestListCategories_ArchivedAndQueryFilters(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.create(t, "Obat bebas", "")
	gone := e.create(t, "Obat lama", "")
	e.archive(t, gone.Id)

	all, err := e.svc.ListCategories(e.ctx, connect.NewRequest(&inventoryifacev1.ListCategoriesRequest{IncludeInactive: true}))
	require.NoError(t, err)
	require.EqualValues(t, 2, all.Msg.Total)

	archived, err := e.svc.ListCategories(e.ctx, connect.NewRequest(&inventoryifacev1.ListCategoriesRequest{OnlyArchived: true}))
	require.NoError(t, err)
	require.Equal(t, []string{"Obat lama"}, names(archived.Msg.Categories))

	found, err := e.svc.ListCategories(e.ctx, connect.NewRequest(&inventoryifacev1.ListCategoriesRequest{Query: "bebas"}))
	require.NoError(t, err)
	require.Equal(t, []string{"Obat bebas"}, names(found.Msg.Categories))
}

func TestListCategories_Empty(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	resp, err := e.svc.ListCategories(e.ctx, connect.NewRequest(&inventoryifacev1.ListCategoriesRequest{}))
	require.NoError(t, err)
	require.EqualValues(t, 0, resp.Msg.Total)
	require.Empty(t, resp.Msg.Categories)
}
