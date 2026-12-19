package sale_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	salesvc "github.com/justmart/backend/internal/service/sale"
)

// acceptance: RESTO-54
func TestSetItemOptions_ReplacesPicksAndNote(t *testing.T) {
	t.Parallel()
	svc, ctx, db, _ := newSaleSvc(t)
	d := seedDishOptions(t, db)
	id := startDraft(t, svc, ctx)
	s, err := addPicks(svc, ctx, id, d.dish, 2, "", d.lvl0)
	require.NoError(t, err)
	itemID := s.Items[0].Id

	r, err := svc.SetItemOptions(ctx, connect.NewRequest(&posifacev1.SetItemOptionsRequest{
		SaleId: id, ItemId: itemID, OptionIds: []string{d.lvl3, d.telur, d.besar}, Note: "tanpa bawang",
	}))
	require.NoError(t, err)
	it := r.Msg.Sale.Items[0]
	require.Equal(t, itemID, it.Id, "the same line")
	require.Equal(t, int32(2), it.Qty, "the qty is kept")
	require.Equal(t, int64(32000+4000+5000), it.UnitPriceSnapshot)
	require.Equal(t, int64(2*41000), it.LineTotal)
	require.Equal(t, "tanpa bawang", it.Note)
	require.Len(t, it.Options, 3)

	// The rules hold here too, and a line of another sale is not found.
	_, err = svc.SetItemOptions(ctx, connect.NewRequest(&posifacev1.SetItemOptionsRequest{SaleId: id, ItemId: itemID, OptionIds: []string{d.telur}}))
	requireToken(t, err, connect.CodeFailedPrecondition, salesvc.OptionRequiredToken)
	other := startDraft(t, svc, ctx)
	_, err = svc.SetItemOptions(ctx, connect.NewRequest(&posifacev1.SetItemOptionsRequest{SaleId: other, ItemId: itemID, OptionIds: []string{d.lvl0}}))
	requireToken(t, err, connect.CodeNotFound, salesvc.ItemNotFoundToken)

	// Back to no priced option: the price falls back to the dish's.
	r, err = svc.SetItemOptions(ctx, connect.NewRequest(&posifacev1.SetItemOptionsRequest{SaleId: id, ItemId: itemID, OptionIds: []string{d.lvl0}}))
	require.NoError(t, err)
	require.Equal(t, int64(32000), r.Msg.Sale.Items[0].UnitPriceSnapshot)
	require.Equal(t, "", r.Msg.Sale.Items[0].Note)
}
