package modifier_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	modsvc "github.com/justmart/backend/internal/service/modifier"
)

// acceptance: RESTO-48
func TestUpdateOption_ChangesNamePriceAndDefault(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dish := e.dish(t, "MN-1", "Nasi Goreng", 32000)
	g, _ := e.group(t, dish, "Nasi", false, 1)
	normal, _ := e.option(t, g, "Normal", 0, true)
	besar, _ := e.option(t, g, "Besar", 4000, false)

	r, err := e.svc.UpdateOption(e.ctx, connect.NewRequest(&inventoryifacev1.UpdateOptionRequest{Id: besar, Name: "Porsi besar", PriceDelta: 5000, IsDefault: true}))
	require.NoError(t, err)
	o := r.Msg.Options.Groups[0].Options
	require.Equal(t, "Porsi besar", o[1].Name)
	require.Equal(t, int64(5000), o[1].PriceDelta)
	require.Equal(t, []string{"Porsi besar"}, defaultsOf(r.Msg.Options, g))

	_, err = e.svc.UpdateOption(e.ctx, connect.NewRequest(&inventoryifacev1.UpdateOptionRequest{Id: normal, Name: "porsi BESAR"}))
	requireToken(t, err, connect.CodeAlreadyExists, modsvc.TokenOptionNameTaken)
	_, err = e.svc.UpdateOption(e.ctx, connect.NewRequest(&inventoryifacev1.UpdateOptionRequest{Id: normal, Name: "Normal", PriceDelta: modsvc.MaxPriceDelta + 1}))
	requireToken(t, err, connect.CodeInvalidArgument, modsvc.TokenPriceInvalid)
	_, err = e.svc.UpdateOption(e.ctx, connect.NewRequest(&inventoryifacev1.UpdateOptionRequest{Id: "00000000-0000-0000-0000-000000000000", Name: "X"}))
	requireToken(t, err, connect.CodeNotFound, modsvc.TokenOptionNotFound)
}
