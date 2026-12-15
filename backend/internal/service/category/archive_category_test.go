package category_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
)

func TestArchiveCategory_EmptyCategoryLeavesTheList(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	c := e.create(t, "Musiman", "")

	resp, err := e.svc.ArchiveCategory(e.ctx, connect.NewRequest(&inventoryifacev1.ArchiveCategoryRequest{Id: c.Id}))
	require.NoError(t, err)
	require.False(t, resp.Msg.Category.Active)

	list, err := e.svc.ListCategories(e.ctx, connect.NewRequest(&inventoryifacev1.ListCategoriesRequest{}))
	require.NoError(t, err)
	require.EqualValues(t, 0, list.Msg.Total)

	// Archiving again is a no-op, not an error.
	_, err = e.svc.ArchiveCategory(e.ctx, connect.NewRequest(&inventoryifacev1.ArchiveCategoryRequest{Id: c.Id}))
	require.NoError(t, err)
}

// Refused while it still holds active products or sub-categories: nothing is
// left without a home. An archived product does not block it.
func TestArchiveCategory_RefusedWhileNotEmpty(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	g := e.create(t, "Obat bebas", "")
	sub := e.create(t, "Vitamin", g.Id)
	e.product(t, "V-1", sub.Id, true)

	_, err := e.svc.ArchiveCategory(e.ctx, connect.NewRequest(&inventoryifacev1.ArchiveCategoryRequest{Id: sub.Id}))
	requireToken(t, err, connect.CodeFailedPrecondition, "category.has_products")

	_, err = e.svc.ArchiveCategory(e.ctx, connect.NewRequest(&inventoryifacev1.ArchiveCategoryRequest{Id: g.Id}))
	requireToken(t, err, connect.CodeFailedPrecondition, "category.has_subcategories")

	other := e.create(t, "Kosong", "")
	e.product(t, "OLD-1", other.Id, false)
	e.archive(t, other.Id)
}

func TestArchiveCategory_UnknownIsNotFound(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	_, err := e.svc.ArchiveCategory(e.ctx, connect.NewRequest(&inventoryifacev1.ArchiveCategoryRequest{Id: unknownID}))
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(err))
}
