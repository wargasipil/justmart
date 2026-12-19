package modifier_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	modsvc "github.com/justmart/backend/internal/service/modifier"
)

// acceptance: RESTO-50
func TestRemoveOptionIngredient_TakesItOff(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	line, _ := ingredientLine(t, e)
	r, err := e.svc.RemoveOptionIngredient(e.ctx, connect.NewRequest(&inventoryifacev1.RemoveOptionIngredientRequest{Id: line}))
	require.NoError(t, err)
	require.Empty(t, r.Msg.Options.Groups[0].Options[0].Ingredients)
	require.Zero(t, r.Msg.Options.Groups[0].Options[0].Cost)

	_, err = e.svc.RemoveOptionIngredient(e.ctx, connect.NewRequest(&inventoryifacev1.RemoveOptionIngredientRequest{Id: line}))
	requireToken(t, err, connect.CodeNotFound, modsvc.TokenIngredientNotFound)
}
