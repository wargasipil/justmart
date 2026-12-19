package sale_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/servicetest"
)

// An open order belongs to the floor (card R8): a Kasir opens an order sent
// to the kitchen by someone else (to add, take a dish off with BATAL, or take
// the payment). Once it is no longer open, the own-sale rule is back.
func TestGetSale_CashierOpensASharedOpenOrder(t *testing.T) {
	t.Parallel()
	svc, ownerCtx, db, _ := newSaleSvc(t)
	ownerSale := startDraft(t, svc, ownerCtx)
	cashierID := seedCashier(t, db, "gs-shared@x.test")
	cashierCtx := servicetest.CtxAs(context.Background(), "CASHIER", cashierID)

	// A plain cart of someone else: still refused.
	_, err := svc.GetSale(cashierCtx, connect.NewRequest(&posifacev1.GetSaleRequest{Id: ownerSale}))
	require.Equal(t, connect.CodePermissionDenied, connect.CodeOf(err))

	// Sent to the kitchen: shared.
	require.NoError(t, db.Model(&model.Sale{}).Where("id = ?", ownerSale).Update("sent_at", time.Now()).Error)
	resp, err := svc.GetSale(cashierCtx, connect.NewRequest(&posifacev1.GetSaleRequest{Id: ownerSale}))
	require.NoError(t, err)
	require.Equal(t, ownerSale, resp.Msg.Sale.Id)

	// No longer open (voided): the own-sale rule again.
	require.NoError(t, db.Model(&model.Sale{}).Where("id = ?", ownerSale).Update("status", "VOIDED").Error)
	_, err = svc.GetSale(cashierCtx, connect.NewRequest(&posifacev1.GetSaleRequest{Id: ownerSale}))
	require.Equal(t, connect.CodePermissionDenied, connect.CodeOf(err))
}
