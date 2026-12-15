package category_test

import (
	"strings"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
)

func TestCreateCategory_GroupAndSub(t *testing.T) {
	t.Parallel()
	e := newEnv(t)

	group, err := e.svc.CreateCategory(e.ctx, connect.NewRequest(&inventoryifacev1.CreateCategoryRequest{
		Name: "  Obat keras  ", Note: " Logo huruf K ", PrescriptionOnly: true,
	}))
	require.NoError(t, err)
	g := group.Msg.Category
	require.NotEmpty(t, g.Id)
	require.Equal(t, "Obat keras", g.Name)
	require.Equal(t, "Logo huruf K", g.Note)
	require.True(t, g.PrescriptionOnly)
	require.True(t, g.Active)
	require.Empty(t, g.ParentId)
	require.Equal(t, e.ownerID, g.CreatedBy)
	require.NotEmpty(t, g.CreatedByName)

	sub := e.create(t, "Antibiotik", g.Id)
	require.Equal(t, g.Id, sub.ParentId)

	got, err := e.svc.GetCategory(e.ctx, connect.NewRequest(&inventoryifacev1.GetCategoryRequest{Id: g.Id}))
	require.NoError(t, err)
	require.EqualValues(t, 1, got.Msg.Category.SubcategoryCount)
}

func TestCreateCategory_Validation(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	cases := []struct {
		name  string
		req   *inventoryifacev1.CreateCategoryRequest
		code  connect.Code
		token string
	}{
		{"name required", &inventoryifacev1.CreateCategoryRequest{Name: "   "}, connect.CodeInvalidArgument, "category.required"},
		{"name too long", &inventoryifacev1.CreateCategoryRequest{Name: strings.Repeat("a", 81)}, connect.CodeInvalidArgument, "category.name_too_long"},
		{"note too long", &inventoryifacev1.CreateCategoryRequest{Name: "X", Note: strings.Repeat("n", 201)}, connect.CodeInvalidArgument, "category.note_too_long"},
		{"unknown parent", &inventoryifacev1.CreateCategoryRequest{Name: "X", ParentId: unknownID}, connect.CodeInvalidArgument, "category.parent_invalid"},
	}
	for _, tc := range cases {
		_, err := e.svc.CreateCategory(e.ctx, connect.NewRequest(tc.req))
		requireToken(t, err, tc.code, tc.token)
	}
}

// Two levels only: a sub-category is never a parent.
func TestCreateCategory_ParentMustBeAGroup(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	g := e.create(t, "Obat bebas", "")
	sub := e.create(t, "Batuk & flu", g.Id)

	_, err := e.svc.CreateCategory(e.ctx, connect.NewRequest(&inventoryifacev1.CreateCategoryRequest{
		Name: "Sirup", ParentId: sub.Id,
	}))
	requireToken(t, err, connect.CodeInvalidArgument, "category.parent_not_group")
}

func TestCreateCategory_ParentArchived(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	g := e.create(t, "Lama", "")
	e.archive(t, g.Id)

	_, err := e.svc.CreateCategory(e.ctx, connect.NewRequest(&inventoryifacev1.CreateCategoryRequest{
		Name: "Baru", ParentId: g.Id,
	}))
	requireToken(t, err, connect.CodeFailedPrecondition, "category.parent_archived")
}

// A name is unique case-insensitively among active siblings, but the same
// name may sit under two different groups.
func TestCreateCategory_NameUniqueAmongSiblings(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.create(t, "Obat bebas", "")
	b := e.create(t, "Alat kesehatan", "")
	e.create(t, "Lainnya", a.Id)

	_, err := e.svc.CreateCategory(e.ctx, connect.NewRequest(&inventoryifacev1.CreateCategoryRequest{
		Name: "LAINNYA", ParentId: a.Id,
	}))
	requireToken(t, err, connect.CodeAlreadyExists, "category.name_taken")

	_, err = e.svc.CreateCategory(e.ctx, connect.NewRequest(&inventoryifacev1.CreateCategoryRequest{
		Name: "obat BEBAS",
	}))
	requireToken(t, err, connect.CodeAlreadyExists, "category.name_taken")

	other := e.create(t, "Lainnya", b.Id)
	require.Equal(t, b.Id, other.ParentId)
}

// Archiving frees the name for a new category.
func TestCreateCategory_ArchivedNameIsFree(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	old := e.create(t, "Musiman", "")
	e.archive(t, old.Id)

	fresh := e.create(t, "Musiman", "")
	require.NotEqual(t, old.Id, fresh.Id)
}
