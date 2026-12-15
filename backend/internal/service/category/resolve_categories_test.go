package category_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
)

// Archived rows resolve too (a product may still point at one); unknown ids
// are omitted.
func TestResolveCategories_IncludesArchived(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	g := e.create(t, "Obat bebas", "")
	sub := e.create(t, "Vitamin", g.Id)
	gone := e.create(t, "Lama", "")
	e.archive(t, gone.Id)

	resp, err := e.svc.ResolveCategories(e.ctx, connect.NewRequest(&inventoryifacev1.ResolveCategoriesRequest{
		Ids: []string{sub.Id, gone.Id, unknownID, sub.Id},
	}))
	require.NoError(t, err)
	byID := map[string]*inventoryifacev1.CategoryRef{}
	for _, r := range resp.Msg.Categories {
		byID[r.Id] = r
	}
	require.Len(t, byID, 2)
	require.Equal(t, "Vitamin", byID[sub.Id].Name)
	require.Equal(t, g.Id, byID[sub.Id].ParentId)
	require.Equal(t, "Lama", byID[gone.Id].Name)
}

func TestResolveCategories_EmptyInput(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	resp, err := e.svc.ResolveCategories(e.ctx, connect.NewRequest(&inventoryifacev1.ResolveCategoriesRequest{}))
	require.NoError(t, err)
	require.Empty(t, resp.Msg.Categories)
}
