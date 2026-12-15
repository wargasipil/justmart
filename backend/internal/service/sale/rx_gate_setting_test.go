package sale_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// With "Wajib scan resep" switched off, a pharmacy till adds and sells a
// prescription-only medicine with no prescription attached; switched back on,
// the same add is refused again.
// acceptance: SET-2
func TestRxGate_OffSellsWithoutPrescription(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	setPharmacyMode(t, db)
	require.NoError(t, common.SetRequirePrescription(context.Background(), db, false))
	prodID := seedRxProduct(t, db, "AMOX", "Amoxicillin", 1000)
	seedStock(t, db, prodID, ownerID, 50)

	saleID := startDraft(t, svc, ctx)
	_, err := svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: saleID, ProductId: prodID, Qty: 2}))
	require.NoError(t, err)
	_, err = svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{
		SaleId:        saleID,
		PaymentSource: posifacev1.PaymentSource_PAYMENT_SOURCE_CASH,
		PaidAmount:    100000,
	}))
	require.NoError(t, err)

	require.NoError(t, common.SetRequirePrescription(context.Background(), db, true))
	second := startDraft(t, svc, ctx)
	_, err = svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: second, ProductId: prodID, Qty: 1}))
	require.Error(t, err)
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
}
