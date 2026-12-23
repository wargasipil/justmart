package modifier_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/errs"
)

// Typed errors (docs/errors.md, card E5): an options refusal names the group,
// the option, the dish and the ingredient.
// acceptance: ERR-43
func TestTypedErrors_ModifierRefusalsCarryData(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kopi := e.dish(t, "KS1", "Kopi susu", 18_000)
	teh := e.dish(t, "TH1", "Es teh", 5_000)
	gula := e.ingredient(t, "GL1", "Gula", "g")
	group, _ := e.group(t, kopi, "Gula", false, 1)
	normal, _ := e.option(t, group, "Normal", 0, false)

	// A taken group name names the other group.
	_, err := e.svc.CreateOptionGroup(e.ctx, connect.NewRequest(&inventoryifacev1.CreateOptionGroupRequest{ProductId: kopi, Name: "gula", MaxSelect: 1}))
	require.Equal(t, connect.CodeAlreadyExists, connect.CodeOf(err))
	tk := errs.CommonOf(err).GetTaken()
	require.Equal(t, "option_group", tk.GetEntity())
	require.Equal(t, group, tk.GetOtherId())

	// An empty option name: required; a long one: max_len 40.
	_, err = e.svc.CreateOption(e.ctx, connect.NewRequest(&inventoryifacev1.CreateOptionRequest{GroupId: group, Name: " "}))
	require.Equal(t, "modifier.option_name_invalid", errs.Token(err))
	require.Equal(t, "required", errs.CommonOf(err).GetInvalidField().GetRule())
	_, err = e.svc.CreateOption(e.ctx, connect.NewRequest(&inventoryifacev1.CreateOptionRequest{GroupId: group, Name: "x234567890123456789012345678901234567890y"}))
	require.Equal(t, "max_len", errs.CommonOf(err).GetInvalidField().GetRule())
	require.EqualValues(t, 40, errs.CommonOf(err).GetInvalidField().GetMax())

	// An ingredient taken twice in one option names it.
	_, err = e.svc.AddOptionIngredient(e.ctx, connect.NewRequest(&inventoryifacev1.AddOptionIngredientRequest{OptionId: normal, ComponentId: gula, QtyBase: 10}))
	require.NoError(t, err)
	_, err = e.svc.AddOptionIngredient(e.ctx, connect.NewRequest(&inventoryifacev1.AddOptionIngredientRequest{OptionId: normal, ComponentId: gula, QtyBase: 5}))
	d, ok := errs.Detail[*inventoryifacev1.ModifierServiceErr](err)
	require.True(t, ok)
	require.Equal(t, "Gula", d.GetComponentTaken().GetComponentName())

	// The dish as its own option ingredient.
	_, err = e.svc.AddOptionIngredient(e.ctx, connect.NewRequest(&inventoryifacev1.AddOptionIngredientRequest{OptionId: normal, ComponentId: kopi, QtyBase: 1}))
	d, _ = errs.Detail[*inventoryifacev1.ModifierServiceErr](err)
	require.Equal(t, "modifier.self", errs.Token(err))
	require.Equal(t, "Kopi susu", d.GetSelf().GetProductName())

	// Copying from a dish without options names it.
	_, err = e.svc.CopyOptions(e.ctx, connect.NewRequest(&inventoryifacev1.CopyOptionsRequest{FromProductId: teh, ToProductId: kopi}))
	d, _ = errs.Detail[*inventoryifacev1.ModifierServiceErr](err)
	require.Equal(t, "modifier.source_empty", errs.Token(err))
	require.Equal(t, "Es teh", d.GetSourceEmpty().GetProductName())

	// An ingredient is not a dish.
	_, err = e.svc.CreateOptionGroup(e.ctx, connect.NewRequest(&inventoryifacev1.CreateOptionGroupRequest{ProductId: gula, Name: "X", MaxSelect: 1}))
	d, _ = errs.Detail[*inventoryifacev1.ModifierServiceErr](err)
	require.Equal(t, "modifier.product_not_item", errs.Token(err))
	require.Equal(t, "Gula", d.GetNotItem().GetProductName())
}
