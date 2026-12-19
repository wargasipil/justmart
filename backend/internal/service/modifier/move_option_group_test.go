package modifier_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	modsvc "github.com/justmart/backend/internal/service/modifier"
)

// acceptance: RESTO-58
func TestMoveOptionGroup_SwapsWithItsNeighbour(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dish := e.dish(t, "MN-1", "Nasi Goreng", 32000)
	a, _ := e.group(t, dish, "Level pedas", true, 1)
	e.group(t, dish, "Tambahan", false, 3)
	c, _ := e.group(t, dish, "Nasi", false, 1)
	move := func(id string, up bool) []string {
		r, err := e.svc.MoveOptionGroup(e.ctx, connect.NewRequest(&inventoryifacev1.MoveOptionGroupRequest{Id: id, Up: up}))
		require.NoError(t, err)
		return groupNames(r.Msg.Options)
	}
	require.Equal(t, []string{"Level pedas", "Nasi", "Tambahan"}, move(c, true))
	require.Equal(t, []string{"Nasi", "Level pedas", "Tambahan"}, move(c, true))
	require.Equal(t, []string{"Nasi", "Level pedas", "Tambahan"}, move(c, true), "already on top")
	require.Equal(t, []string{"Nasi", "Tambahan", "Level pedas"}, move(a, false))

	_, err := e.svc.MoveOptionGroup(e.ctx, connect.NewRequest(&inventoryifacev1.MoveOptionGroupRequest{Id: "00000000-0000-0000-0000-000000000000"}))
	requireToken(t, err, connect.CodeNotFound, modsvc.TokenGroupNotFound)
}
