package productdiscount_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/errs"
)

// Discount rules land on their fields: a percentage above 100, a negative
// minimum quantity, a bad end date; an unknown discount is named by id.
// acceptance: ERR-30
func TestTypedErrors_DiscountRefusalsAreFieldRules(t *testing.T) {
	t.Parallel()
	svc, db := newSvc(t)
	prod := seedProduct(t, db, "TE-DSC")

	_, err := svc.CreateProductDiscount(ctx(), connect.NewRequest(&inventoryifacev1.CreateProductDiscountRequest{
		ProductId: prod, DiscountType: "PERCENT", Value: 15000,
	}))
	requireToken(t, err, connect.CodeInvalidArgument, "product_discount.value_invalid")
	inv := errs.CommonOf(err).GetInvalidField()
	require.Equal(t, "value", inv.GetField())
	require.Equal(t, "range", inv.GetRule())
	require.Equal(t, int64(100), inv.GetMax())

	_, err = svc.CreateProductDiscount(ctx(), connect.NewRequest(&inventoryifacev1.CreateProductDiscountRequest{
		ProductId: prod, DiscountType: "PERCENT", Value: 1000, MinQty: -1,
	}))
	requireToken(t, err, connect.CodeInvalidArgument, "product_discount.threshold_invalid")
	require.Equal(t, "min_qty", errs.CommonOf(err).GetInvalidField().GetField())

	_, err = svc.CreateProductDiscount(ctx(), connect.NewRequest(&inventoryifacev1.CreateProductDiscountRequest{
		ProductId: prod, DiscountType: "PERCENT", Value: 1000, ExpiresAt: "besok",
	}))
	requireToken(t, err, connect.CodeInvalidArgument, "product_discount.bad_expiry")
	require.Equal(t, "expires_at", errs.CommonOf(err).GetInvalidField().GetField())

	missing := "00000000-0000-0000-0000-00000000dead"
	_, err = svc.DeleteProductDiscount(ctx(), connect.NewRequest(&inventoryifacev1.DeleteProductDiscountRequest{Id: missing}))
	requireToken(t, err, connect.CodeNotFound, "product_discount.not_found")
	require.Equal(t, missing, errs.CommonOf(err).GetNotFound().GetId())
}
