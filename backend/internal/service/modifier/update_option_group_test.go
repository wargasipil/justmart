package modifier_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	modsvc "github.com/justmart/backend/internal/service/modifier"
)

// acceptance: RESTO-49
func TestUpdateOptionGroup_RulesAndDefaults(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dish := e.dish(t, "MN-1", "Es Kopi Susu", 22000)
	g, _ := e.group(t, dish, "Tambahan", false, 3)
	e.option(t, g, "Extra shot", 5000, true)
	e.option(t, g, "Less sugar", 0, true)
	e.group(t, dish, "Gula", false, 1)
	update := func(name string, required bool, max int32) (*inventoryifacev1.MenuOptions, error) {
		r, err := e.svc.UpdateOptionGroup(e.ctx, connect.NewRequest(&inventoryifacev1.UpdateOptionGroupRequest{Id: g, Name: name, Required: required, MaxSelect: max}))
		if err != nil {
			return nil, err
		}
		return r.Msg.Options, nil
	}

	o, err := update("Tambahan kopi", true, 2)
	require.NoError(t, err)
	require.Equal(t, "Tambahan kopi", o.Groups[0].Name)
	require.True(t, o.Groups[0].Required)

	_, err = update("gula", false, 2)
	requireToken(t, err, connect.CodeAlreadyExists, modsvc.TokenGroupNameTaken)
	_, err = update("Tambahan", false, 21)
	requireToken(t, err, connect.CodeInvalidArgument, modsvc.TokenMaxInvalid)

	// Turned pick-one: only its first default stays.
	o, err = update("Tambahan", false, 1)
	require.NoError(t, err)
	require.Equal(t, []string{"Extra shot"}, defaultsOf(o, g))
}

// acceptance: RESTO-49
func TestUpdateOptionGroup_MaxBelowItsDefaultsIsRefused(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dish := e.dish(t, "MN-1", "Nasi Goreng", 32000)
	g, _ := e.group(t, dish, "Tambahan", false, 3)
	e.option(t, g, "Telur", 4000, true)
	e.option(t, g, "Kerupuk", 2000, true)
	e.option(t, g, "Ayam", 6000, true)
	_, err := e.svc.UpdateOptionGroup(e.ctx, connect.NewRequest(&inventoryifacev1.UpdateOptionGroupRequest{Id: g, Name: "Tambahan", MaxSelect: 2}))
	requireToken(t, err, connect.CodeFailedPrecondition, modsvc.TokenTooManyDefaults)
	_, err = e.svc.UpdateOptionGroup(e.ctx, connect.NewRequest(&inventoryifacev1.UpdateOptionGroupRequest{Id: "00000000-0000-0000-0000-000000000000", Name: "X", MaxSelect: 1}))
	requireToken(t, err, connect.CodeNotFound, modsvc.TokenGroupNotFound)
}
