package modifier_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	modsvc "github.com/justmart/backend/internal/service/modifier"
)

// acceptance: RESTO-48
func TestCreateOption_AddsOptionsWithPrices(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dish := e.dish(t, "MN-1", "Nasi Goreng", 32000)
	g, _ := e.group(t, dish, "Tambahan", false, 3)
	e.option(t, g, "Telur ceplok", 4000, false)
	_, o := e.option(t, g, "Kerupuk", 2000, false)
	opts := o.Groups[0].Options
	require.Len(t, opts, 2)
	require.Equal(t, "Telur ceplok", opts[0].Name)
	require.Equal(t, int64(4000), opts[0].PriceDelta)
	require.Equal(t, "Kerupuk", opts[1].Name)

	call := func(name string, price int64) error {
		_, err := e.svc.CreateOption(e.ctx, connect.NewRequest(&inventoryifacev1.CreateOptionRequest{GroupId: g, Name: name, PriceDelta: price}))
		return err
	}
	requireToken(t, call("KERUPUK", 0), connect.CodeAlreadyExists, modsvc.TokenOptionNameTaken)
	requireToken(t, call("", 0), connect.CodeInvalidArgument, modsvc.TokenOptionNameInvalid)
	requireToken(t, call("Sosis", -1), connect.CodeInvalidArgument, modsvc.TokenPriceInvalid)
	_, err := e.svc.CreateOption(e.ctx, connect.NewRequest(&inventoryifacev1.CreateOptionRequest{GroupId: "00000000-0000-0000-0000-000000000000", Name: "X"}))
	requireToken(t, err, connect.CodeNotFound, modsvc.TokenGroupNotFound)
}

// acceptance: RESTO-49
func TestCreateOption_DefaultsFollowTheGroup(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dish := e.dish(t, "MN-1", "Nasi Goreng", 32000)
	nasi, _ := e.group(t, dish, "Nasi", false, 1)
	e.option(t, nasi, "Normal", 0, true)
	_, o := e.option(t, nasi, "Porsi besar", 5000, true)
	require.Equal(t, []string{"Porsi besar"}, defaultsOf(o, nasi), "pick-one keeps one default")

	extra, _ := e.group(t, dish, "Tambahan", false, 2)
	e.option(t, extra, "Telur", 4000, true)
	e.option(t, extra, "Kerupuk", 2000, true)
	_, err := e.svc.CreateOption(e.ctx, connect.NewRequest(&inventoryifacev1.CreateOptionRequest{GroupId: extra, Name: "Ayam", PriceDelta: 6000, IsDefault: true}))
	requireToken(t, err, connect.CodeFailedPrecondition, modsvc.TokenTooManyDefaults)
	require.Len(t, e.get(t, dish).Groups[1].Options, 2, "the refused option was not kept")
}
