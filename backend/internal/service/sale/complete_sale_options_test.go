package sale_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// acceptance: RESTO-55
func TestCompleteSale_DrawsTheOptionsIngredients(t *testing.T) {
	t.Parallel()
	svc, ctx, db, owner := newSaleSvc(t)
	d := seedDishOptions(t, db)
	rice := ingredientOf(t, db, "BB-1", "Nasi putih")
	egg := ingredientOf(t, db, "BB-2", "Telur ayam")
	recipeLine(t, db, d.dish, rice, 200)
	require.NoError(t, db.Create(&model.MenuOptionIngredient{OptionID: d.telur, ComponentProductID: egg, QtyBase: 1}).Error)
	require.NoError(t, db.Create(&model.MenuOptionIngredient{OptionID: d.besar, ComponentProductID: rice, QtyBase: 100}).Error)
	lotAt(t, db, rice, owner, 1000, 14, common.NoExpiryDate, 1)
	lotAt(t, db, egg, owner, 1, 2100, common.NoExpiryDate, 1) // one egg only

	id := startDraft(t, svc, ctx)
	s, err := addPicks(svc, ctx, id, d.dish, 2, "", d.lvl3, d.telur, d.besar)
	require.NoError(t, err)
	itemID := s.Items[0].Id
	_, err = svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{
		SaleId: id, PaymentSource: posifacev1.PaymentSource_PAYMENT_SOURCE_NON_CASH,
	}))
	require.NoError(t, err, "a short option ingredient never refuses the sale")

	// Recipe 2 x 200 g + Porsi besar 2 x 100 g of rice; Telur 2 x 1, one short.
	require.Equal(t, int64(1000-600), stockOf(t, db, rice))
	require.Equal(t, int64(-1), stockOf(t, db, egg))
	var mvs []model.StockMovement
	require.NoError(t, db.Where("sale_item_id = ?", itemID).Find(&mvs).Error)
	for _, mv := range mvs {
		require.Equal(t, "SALE", mv.Type)
	}

	// A refund with the ingredients puts them back, option ingredients too.
	_, err = svc.RefundSale(ctx, connect.NewRequest(&posifacev1.RefundSaleRequest{
		SaleId: id, Restock: true, RestockIngredients: true, Reason: "salah pesan",
	}))
	require.NoError(t, err)
	require.Equal(t, int64(1000), stockOf(t, db, rice))
	require.Equal(t, int64(1), stockOf(t, db, egg))
}
