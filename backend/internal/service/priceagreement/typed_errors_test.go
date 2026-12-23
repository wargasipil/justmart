package priceagreement_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/errs"
)

// A second active agreement names the supplier, product and unit it collides
// on (and the agreement holding the slot); dates the wrong way round carry
// both dates.
// acceptance: ERR-30
func TestTypedErrors_PriceAgreementRefusalsCarryData(t *testing.T) {
	t.Parallel()
	svc, db := newSvc(t)
	sup := seedSupplier(t, db, "PBF")
	prod, _, box := seedProductWithUnits(t, db, "TE-AGR")

	first, err := svc.CreatePriceAgreement(ctx(), connect.NewRequest(&inventoryifacev1.CreatePriceAgreementRequest{
		SupplierId: sup, ProductId: prod, ProductUnitId: box, Price: 78000,
	}))
	require.NoError(t, err)
	_, err = svc.CreatePriceAgreement(ctx(), connect.NewRequest(&inventoryifacev1.CreatePriceAgreementRequest{
		SupplierId: sup, ProductId: prod, ProductUnitId: box, Price: 80000,
	}))
	requireToken(t, err, connect.CodeAlreadyExists, "price_agreement.exists")
	d, ok := errs.Detail[*inventoryifacev1.PriceAgreementServiceErr](err)
	require.True(t, ok)
	ex := d.GetExists()
	require.Equal(t, first.Msg.Agreement.Id, ex.GetAgreementId())
	require.Equal(t, "PBF Co", ex.GetSupplierName())
	require.Equal(t, "TE-AGR Item", ex.GetProductName())
	require.Equal(t, "box", ex.GetUnitName())

	_, err = svc.CreatePriceAgreement(ctx(), connect.NewRequest(&inventoryifacev1.CreatePriceAgreementRequest{
		SupplierId: sup, ProductId: prod, ProductUnitId: box, Price: 1, ValidFrom: "2027-02-01", ValidUntil: "2027-01-01",
	}))
	requireToken(t, err, connect.CodeInvalidArgument, "price_agreement.bad_dates")
	d, ok = errs.Detail[*inventoryifacev1.PriceAgreementServiceErr](err)
	require.True(t, ok)
	require.Less(t, d.GetDatesInvalid().GetValidUntilUnix(), d.GetDatesInvalid().GetValidFromUnix())

	_, err = svc.CreatePriceAgreement(ctx(), connect.NewRequest(&inventoryifacev1.CreatePriceAgreementRequest{
		SupplierId: sup, ProductId: prod, ProductUnitId: box, Price: 1, ValidUntil: "1/2/2027",
	}))
	requireToken(t, err, connect.CodeInvalidArgument, "price_agreement.date_invalid")
	require.Equal(t, "valid_until", errs.CommonOf(err).GetInvalidField().GetField())
}
