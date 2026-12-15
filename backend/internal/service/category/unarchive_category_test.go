package category_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
)

func unarchive(e env, id string) (*inventoryifacev1.Category, error) {
	resp, err := e.svc.UnarchiveCategory(e.ctx, connect.NewRequest(&inventoryifacev1.UnarchiveCategoryRequest{Id: id}))
	if err != nil {
		return nil, err
	}
	return resp.Msg.Category, nil
}

func TestUnarchiveCategory_BringsItBack(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	g := e.create(t, "Obat bebas", "")
	sub := e.create(t, "Vitamin", g.Id)
	e.archive(t, sub.Id)

	c, err := unarchive(e, sub.Id)
	require.NoError(t, err)
	require.True(t, c.Active)
	require.Equal(t, g.Id, c.ParentId)

	// Unarchiving an active category is a no-op.
	_, err = unarchive(e, sub.Id)
	require.NoError(t, err)
}

// The name may have been reused while it was archived.
func TestUnarchiveCategory_NameTakenWhileArchived(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	old := e.create(t, "Musiman", "")
	e.archive(t, old.Id)
	e.create(t, "musiman", "")

	_, err := unarchive(e, old.Id)
	requireToken(t, err, connect.CodeAlreadyExists, "category.name_taken")
}

// A sub-category cannot come back under an archived group.
func TestUnarchiveCategory_GroupArchived(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	g := e.create(t, "Lama", "")
	sub := e.create(t, "Sisa", g.Id)
	e.archive(t, sub.Id)
	e.archive(t, g.Id)

	_, err := unarchive(e, sub.Id)
	requireToken(t, err, connect.CodeFailedPrecondition, "category.parent_archived")
}

func TestUnarchiveCategory_UnknownIsNotFound(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	_, err := unarchive(e, unknownID)
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(err))
}
