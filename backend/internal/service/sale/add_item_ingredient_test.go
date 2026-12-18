package sale_test

import (
	"errors"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/sale"
)

// An ingredient (bahan baku) is stocked but never sold: adding it to a sale is
// refused with a stable token, and a sellable product beside it still sells.
// acceptance: RESTO-6
func TestAddItem_IngredientIsNotSellable(t *testing.T) {
	t.Parallel()
	svc, ctx, db, _ := newSaleSvc(t)
	dish := seedProduct(t, db, "resto-dish", "Nasi goreng", 32000)
	egg := seedProduct(t, db, "resto-egg", "Telur ayam", 2100)
	require.NoError(t, db.Table("products").Where("id = ?", egg).
		Update("product_kind", common.ProductKindIngredient).Error)
	saleID := startDraft(t, svc, ctx)

	_, err := svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: saleID, ProductId: egg, Qty: 1}))
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
	var ce *connect.Error
	require.True(t, errors.As(err, &ce))
	require.Equal(t, sale.ProductNotSellableToken, ce.Message())

	resp, err := svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: saleID, ProductId: dish, Qty: 1}))
	require.NoError(t, err)
	require.Len(t, resp.Msg.Sale.Items, 1)
}
