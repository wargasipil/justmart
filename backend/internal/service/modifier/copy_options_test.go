package modifier_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	modsvc "github.com/justmart/backend/internal/service/modifier"
)

// acceptance: RESTO-58
func TestCopyOptions_CopiesGroupsOnce(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	from := e.dish(t, "MN-1", "Es Kopi Susu", 22000)
	to := e.dish(t, "MN-2", "Kopi Susu Gula Aren", 24000)
	empty := e.dish(t, "MN-3", "Es Teh", 8000)
	sugar := e.ingredient(t, "BB-1", "Gula aren", "ml")
	g, _ := e.group(t, from, "Gula", false, 1)
	less, _ := e.option(t, g, "Less sugar", 0, true)
	_, err := e.svc.AddOptionIngredient(e.ctx, connect.NewRequest(&inventoryifacev1.AddOptionIngredientRequest{OptionId: less, ComponentId: sugar, QtyBase: 5}))
	require.NoError(t, err)
	shot, _ := e.group(t, from, "Tambahan", false, 2)
	e.option(t, shot, "Extra shot", 5000, false)
	e.group(t, to, "tambahan", false, 1) // the target has its own Tambahan

	r, err := e.svc.CopyOptions(e.ctx, connect.NewRequest(&inventoryifacev1.CopyOptionsRequest{FromProductId: from, ToProductId: to}))
	require.NoError(t, err)
	require.Equal(t, int32(1), r.Msg.Copied)
	require.Equal(t, []string{"tambahan", "Gula"}, groupNames(r.Msg.Options))
	gula := r.Msg.Options.Groups[1]
	require.Equal(t, "Less sugar", gula.Options[0].Name)
	require.True(t, gula.Options[0].IsDefault)
	require.Equal(t, int64(5), gula.Options[0].Ingredients[0].QtyBase)

	r, err = e.svc.CopyOptions(e.ctx, connect.NewRequest(&inventoryifacev1.CopyOptionsRequest{FromProductId: from, ToProductId: to}))
	require.NoError(t, err)
	require.Zero(t, r.Msg.Copied, "a second copy adds nothing")

	_, err = e.svc.CopyOptions(e.ctx, connect.NewRequest(&inventoryifacev1.CopyOptionsRequest{FromProductId: empty, ToProductId: to}))
	requireToken(t, err, connect.CodeFailedPrecondition, modsvc.TokenSourceEmpty)
	_, err = e.svc.CopyOptions(e.ctx, connect.NewRequest(&inventoryifacev1.CopyOptionsRequest{FromProductId: from, ToProductId: from}))
	requireToken(t, err, connect.CodeInvalidArgument, modsvc.TokenSelf)
}
