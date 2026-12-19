package modifier_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	modsvc "github.com/justmart/backend/internal/service/modifier"
	"github.com/justmart/backend/internal/service/servicetest"
)

// acceptance: RESTO-56
func TestSetOptionSoldOut_ByTheTill(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dish := e.dish(t, "MN-1", "Nasi Goreng", 32000)
	g, _ := e.group(t, dish, "Tambahan", false, 3)
	sosis, _ := e.option(t, g, "Sosis", 3000, false)
	cashier := servicetest.CtxAs(context.Background(), "CASHIER", e.ownerID)

	r, err := e.svc.SetOptionSoldOut(cashier, connect.NewRequest(&inventoryifacev1.SetOptionSoldOutRequest{Id: sosis, SoldOut: true}))
	require.NoError(t, err)
	require.True(t, r.Msg.Options.Groups[0].Options[0].SoldOut)
	r, err = e.svc.SetOptionSoldOut(cashier, connect.NewRequest(&inventoryifacev1.SetOptionSoldOutRequest{Id: sosis, SoldOut: false}))
	require.NoError(t, err)
	require.False(t, r.Msg.Options.Groups[0].Options[0].SoldOut)

	_, err = e.svc.SetOptionSoldOut(cashier, connect.NewRequest(&inventoryifacev1.SetOptionSoldOutRequest{Id: "00000000-0000-0000-0000-000000000000", SoldOut: true}))
	requireToken(t, err, connect.CodeNotFound, modsvc.TokenOptionNotFound)
}
