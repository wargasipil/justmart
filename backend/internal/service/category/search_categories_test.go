package category_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
)

func TestSearchCategories_ActiveMatchesOnly(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	g := e.create(t, "Obat bebas", "")
	e.create(t, "Obat batuk", g.Id)
	e.create(t, "Alat kesehatan", "")
	gone := e.create(t, "Obat lama", "")
	e.archive(t, gone.Id)

	resp, err := e.svc.SearchCategories(e.ctx, connect.NewRequest(&inventoryifacev1.SearchCategoriesRequest{Query: "obat"}))
	require.NoError(t, err)
	require.Equal(t, []string{"Obat batuk", "Obat bebas"}, names(resp.Msg.Categories))

	limited, err := e.svc.SearchCategories(e.ctx, connect.NewRequest(&inventoryifacev1.SearchCategoriesRequest{Limit: 1}))
	require.NoError(t, err)
	require.Len(t, limited.Msg.Categories, 1)
}

func TestSearchCategories_NoMatch(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.create(t, "Obat bebas", "")
	resp, err := e.svc.SearchCategories(e.ctx, connect.NewRequest(&inventoryifacev1.SearchCategoriesRequest{Query: "zzz"}))
	require.NoError(t, err)
	require.Empty(t, resp.Msg.Categories)
}
