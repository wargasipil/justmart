package category_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
)

func update(e env, id, name, parentID string) (*inventoryifacev1.Category, error) {
	resp, err := e.svc.UpdateCategory(e.ctx, connect.NewRequest(&inventoryifacev1.UpdateCategoryRequest{
		Id: id, Name: name, ParentId: parentID,
	}))
	if err != nil {
		return nil, err
	}
	return resp.Msg.Category, nil
}

func TestUpdateCategory_RenameAndMove(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.create(t, "Obat bebas", "")
	b := e.create(t, "Obat keras", "")
	sub := e.create(t, "Antibiotik", a.Id)

	got, err := e.svc.UpdateCategory(e.ctx, connect.NewRequest(&inventoryifacev1.UpdateCategoryRequest{
		Id: sub.Id, Name: " Antibiotik oral ", ParentId: b.Id, Note: "Perlu resep", PrescriptionOnly: true,
	}))
	require.NoError(t, err)
	c := got.Msg.Category
	require.Equal(t, "Antibiotik oral", c.Name)
	require.Equal(t, b.Id, c.ParentId)
	require.Equal(t, "Perlu resep", c.Note)
	require.True(t, c.PrescriptionOnly)

	// An empty parent turns the sub-category into a group.
	c, err = update(e, sub.Id, "Antibiotik oral", "")
	require.NoError(t, err)
	require.Empty(t, c.ParentId)
}

// A group holding sub-categories cannot move under another group (three
// levels), and a category cannot be its own parent.
func TestUpdateCategory_TwoLevelRule(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.create(t, "Obat bebas", "")
	b := e.create(t, "Obat keras", "")
	e.create(t, "Vitamin", a.Id)

	_, err := update(e, a.Id, "Obat bebas", b.Id)
	requireToken(t, err, connect.CodeFailedPrecondition, "category.group_has_subcategories")

	_, err = update(e, b.Id, "Obat keras", b.Id)
	requireToken(t, err, connect.CodeInvalidArgument, "category.parent_invalid")
}

func TestUpdateCategory_NameTakenBySibling(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.create(t, "Obat bebas", "")
	b := e.create(t, "Obat keras", "")

	_, err := update(e, b.Id, "OBAT BEBAS", "")
	requireToken(t, err, connect.CodeAlreadyExists, "category.name_taken")

	// Keeping its own name is not a clash.
	c, err := update(e, b.Id, "Obat keras", "")
	require.NoError(t, err)
	require.Equal(t, "Obat keras", c.Name)
}

// A sub-category whose group was archived later can still be renamed in
// place: only a CHANGED parent is re-checked.
func TestUpdateCategory_UnderArchivedGroupStaysEditable(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	g := e.create(t, "Lama", "")
	sub := e.create(t, "Sisa", g.Id)
	// Archive the sub, then the (now empty) group, then bring the sub back is
	// refused — but renaming the archived sub where it is must work.
	e.archive(t, sub.Id)
	e.archive(t, g.Id)

	c, err := update(e, sub.Id, "Sisa stok", g.Id)
	require.NoError(t, err)
	require.Equal(t, "Sisa stok", c.Name)
}

func TestUpdateCategory_Validation(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	c := e.create(t, "Obat bebas", "")

	_, err := update(e, c.Id, " ", "")
	requireToken(t, err, connect.CodeInvalidArgument, "category.required")

	_, err = update(e, unknownID, "X", "")
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(err))
}
