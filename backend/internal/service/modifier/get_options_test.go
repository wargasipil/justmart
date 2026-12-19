package modifier_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	modsvc "github.com/justmart/backend/internal/service/modifier"
)

// acceptance: RESTO-48
func TestGetOptions_GroupsAndOptionsInOrder(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dish := e.dish(t, "MN-1", "Nasi Goreng", 32000)
	require.Empty(t, e.get(t, dish).Groups, "a dish without options")
	level, _ := e.group(t, dish, "Level pedas", true, 1)
	for _, n := range []string{"0", "1", "2", "3"} {
		e.option(t, level, n, 0, false)
	}
	o := e.get(t, dish)
	require.Equal(t, dish, o.ProductId)
	require.Len(t, o.Groups[0].Options, 4)
	require.Equal(t, "3", o.Groups[0].Options[3].Name)

	_, err := e.svc.GetOptions(e.ctx, connect.NewRequest(&inventoryifacev1.GetOptionsRequest{ProductId: "00000000-0000-0000-0000-000000000000"}))
	requireToken(t, err, connect.CodeNotFound, modsvc.TokenProductNotFound)
}
