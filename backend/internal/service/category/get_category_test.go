package category_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
)

func TestGetCategory_CountsActiveProductsAndSubs(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	g := e.create(t, "Obat bebas", "")
	sub := e.create(t, "Vitamin", g.Id)
	gone := e.create(t, "Lama", g.Id)
	e.archive(t, gone.Id)

	e.product(t, "G-1", g.Id, true)
	e.product(t, "S-1", sub.Id, true)
	e.product(t, "S-2", sub.Id, true)
	e.product(t, "S-3", sub.Id, false) // archived products do not count

	got, err := e.svc.GetCategory(e.ctx, connect.NewRequest(&inventoryifacev1.GetCategoryRequest{Id: g.Id}))
	require.NoError(t, err)
	require.EqualValues(t, 1, got.Msg.Category.ProductCount, "a group counts only its OWN products")
	require.EqualValues(t, 1, got.Msg.Category.SubcategoryCount, "archived subs do not count")

	got, err = e.svc.GetCategory(e.ctx, connect.NewRequest(&inventoryifacev1.GetCategoryRequest{Id: sub.Id}))
	require.NoError(t, err)
	require.EqualValues(t, 2, got.Msg.Category.ProductCount)
}

// An archived category is still readable: a product may point at it.
func TestGetCategory_ArchivedIsReadable(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	c := e.create(t, "Lama", "")
	e.archive(t, c.Id)

	got, err := e.svc.GetCategory(e.ctx, connect.NewRequest(&inventoryifacev1.GetCategoryRequest{Id: c.Id}))
	require.NoError(t, err)
	require.False(t, got.Msg.Category.Active)
}

func TestGetCategory_UnknownIsNotFound(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	_, err := e.svc.GetCategory(e.ctx, connect.NewRequest(&inventoryifacev1.GetCategoryRequest{Id: unknownID}))
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(err))

	_, err = e.svc.GetCategory(e.ctx, connect.NewRequest(&inventoryifacev1.GetCategoryRequest{}))
	require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err))
}
