package sale_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// acceptance: RESTO-35
func TestListOpenOrders_SentAndUnpaidOldestFirst(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	restaurantShop(t, db, 0, common.CounterFlowPayLater)
	newer := cartOf(t, svc, ctx, db, ownerID, "oo-1", 20_000, 1)
	older := cartOf(t, svc, ctx, db, ownerID, "oo-2", 15_000, 2)
	paid := cartOf(t, svc, ctx, db, ownerID, "oo-3", 10_000, 1)
	cartOf(t, svc, ctx, db, ownerID, "oo-4", 10_000, 1) // never sent: an ordinary cart
	for _, id := range []string{newer, older, paid} {
		_, err := svc.SendSale(ctx, connect.NewRequest(&posifacev1.SendSaleRequest{SaleId: id}))
		require.NoError(t, err)
	}
	require.NoError(t, db.Model(&model.Sale{}).Where("id = ?", older).Update("sent_at", time.Now().Add(-20*time.Minute)).Error)
	_, err := svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{
		SaleId: paid, PaymentSource: posifacev1.PaymentSource_PAYMENT_SOURCE_NON_CASH}))
	require.NoError(t, err)

	resp, err := svc.ListOpenOrders(ctx, connect.NewRequest(&posifacev1.ListOpenOrdersRequest{}))
	require.NoError(t, err)
	require.Equal(t, int32(2), resp.Msg.Total)
	require.Len(t, resp.Msg.Orders, 2)
	require.Equal(t, older, resp.Msg.Orders[0].Id, "waiting longest first")
	require.Equal(t, newer, resp.Msg.Orders[1].Id)
	require.Len(t, resp.Msg.Orders[0].Items, 1)
	require.Equal(t, int32(2), resp.Msg.Orders[0].Items[0].Qty)

	page, err := svc.ListOpenOrders(ctx, connect.NewRequest(&posifacev1.ListOpenOrdersRequest{Limit: 1, Offset: 1}))
	require.NoError(t, err)
	require.Equal(t, int32(2), page.Msg.Total)
	require.Len(t, page.Msg.Orders, 1)
	require.Equal(t, newer, page.Msg.Orders[0].Id)
}
