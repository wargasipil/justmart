package recipe_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
)

// acceptance: RESTO-18
func TestSetSoldOut_MarksAndClears(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dish := e.item(t, "MN-1", "Nasi Goreng", 32000, "")
	r, err := e.svc.SetSoldOut(e.ctx, connect.NewRequest(&inventoryifacev1.SetSoldOutRequest{ProductId: dish, SoldOut: true}))
	require.NoError(t, err)
	require.True(t, r.Msg.Availability.SoldOut)
	require.False(t, r.Msg.Availability.AvailableNow)
	r, err = e.svc.SetSoldOut(e.ctx, connect.NewRequest(&inventoryifacev1.SetSoldOutRequest{ProductId: dish, SoldOut: false}))
	require.NoError(t, err)
	require.True(t, r.Msg.Availability.AvailableNow)

	rice := e.ingredient(t, "BB-1", "Beras", "g", "kg", 1000)
	_, err = e.svc.SetSoldOut(e.ctx, connect.NewRequest(&inventoryifacev1.SetSoldOutRequest{ProductId: rice, SoldOut: true}))
	requireToken(t, err, connect.CodeFailedPrecondition, "recipe.product_not_item")
}
