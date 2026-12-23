package productpricetier_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/errs"
)

// A second grosir tier from the same quantity names the tier that has it.
// acceptance: ERR-30
func TestTypedErrors_TierTakenNamesTheTier(t *testing.T) {
	t.Parallel()
	svc, db, ctx := newSvc(t)
	prod, _, box := seedProductWithUnits(t, db, "TE-TIER")
	first := create(t, ctx, svc, prod, box, 5, 100000)

	_, err := svc.CreateProductPriceTier(ctx, connect.NewRequest(&inventoryifacev1.CreateProductPriceTierRequest{
		ProductId: prod, ProductUnitId: box, MinQty: 5, Price: 99000,
	}))
	requireToken(t, err, connect.CodeAlreadyExists, "product_price_tier.tier_taken")
	d, ok := errs.Detail[*inventoryifacev1.ProductPriceTierServiceErr](err)
	require.True(t, ok)
	tk := d.GetTierTaken()
	require.Equal(t, first.Id, tk.GetTierId())
	require.Equal(t, "TE-TIER Item", tk.GetProductName())
	require.Equal(t, "box", tk.GetUnitName())
	require.Equal(t, int32(5), tk.GetMinQty())
	require.Equal(t, int64(100000), tk.GetTierPrice())

	_, err = svc.CreateProductPriceTier(ctx, connect.NewRequest(&inventoryifacev1.CreateProductPriceTierRequest{
		ProductId: prod, ProductUnitId: box, MinQty: 1, Price: 1,
	}))
	requireToken(t, err, connect.CodeInvalidArgument, "product_price_tier.min_qty_invalid")
	require.Equal(t, "min_qty", errs.CommonOf(err).GetInvalidField().GetField())
	require.Equal(t, int64(2), errs.CommonOf(err).GetInvalidField().GetMin())
}
