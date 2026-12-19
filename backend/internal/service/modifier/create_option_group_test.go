package modifier_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	modsvc "github.com/justmart/backend/internal/service/modifier"
)

// acceptance: RESTO-48
func TestCreateOptionGroup_AddsGroupsInOrder(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dish := e.dish(t, "MN-014", "Nasi Goreng Kampung", 32000)
	e.group(t, dish, "Level pedas", true, 1)
	_, o := e.group(t, dish, "  Tambahan  ", false, 3)
	require.Equal(t, []string{"Level pedas", "Tambahan"}, groupNames(o))
	require.True(t, o.Groups[0].Required)
	require.Equal(t, int32(3), o.Groups[1].MaxSelect)
}

// acceptance: RESTO-48
func TestCreateOptionGroup_Refusals(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dish := e.dish(t, "MN-1", "Nasi Goreng", 32000)
	egg := e.ingredient(t, "BB-1", "Telur", "butir")
	e.group(t, dish, "Level pedas", true, 1)
	call := func(product, name string, max int32) error {
		_, err := e.svc.CreateOptionGroup(e.ctx, connect.NewRequest(&inventoryifacev1.CreateOptionGroupRequest{ProductId: product, Name: name, MaxSelect: max}))
		return err
	}
	requireToken(t, call(dish, "level PEDAS", 1), connect.CodeAlreadyExists, modsvc.TokenGroupNameTaken)
	requireToken(t, call(dish, "   ", 1), connect.CodeInvalidArgument, modsvc.TokenGroupNameInvalid)
	requireToken(t, call(dish, "Nasi", 0), connect.CodeInvalidArgument, modsvc.TokenMaxInvalid)
	requireToken(t, call(dish, "Nasi", modsvc.MaxSelect+1), connect.CodeInvalidArgument, modsvc.TokenMaxInvalid)
	requireToken(t, call(egg, "Nasi", 1), connect.CodeFailedPrecondition, modsvc.TokenNotItem)
	requireToken(t, call("00000000-0000-0000-0000-000000000000", "Nasi", 1), connect.CodeNotFound, modsvc.TokenProductNotFound)
}
