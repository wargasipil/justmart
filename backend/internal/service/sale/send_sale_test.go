package sale_test

import (
	"context"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	salesvc "github.com/justmart/backend/internal/service/sale"
)

// acceptance: RESTO-34
func TestSendSale_OpensAnOrderTheSweeperKeeps(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	restaurantShop(t, db, 0, common.CounterFlowPayLater)
	first := cartOf(t, svc, ctx, db, ownerID, "ss-1", 20_000, 1)
	second := cartOf(t, svc, ctx, db, ownerID, "ss-2", 15_000, 1)

	a, err := svc.SendSale(ctx, connect.NewRequest(&posifacev1.SendSaleRequest{SaleId: first, OrderName: "  Budi "}))
	require.NoError(t, err)
	require.Equal(t, posifacev1.SaleStatus_SALE_STATUS_DRAFT, a.Msg.Sale.Status, "sent, not paid")
	require.NotZero(t, a.Msg.Sale.SentAt)
	require.Equal(t, int32(1), a.Msg.Sale.QueueNo)
	require.Equal(t, "Budi", a.Msg.Sale.OrderName)

	b, err := svc.SendSale(ctx, connect.NewRequest(&posifacev1.SendSaleRequest{SaleId: second}))
	require.NoError(t, err)
	require.Equal(t, int32(2), b.Msg.Sale.QueueNo)

	// Sending again (more dishes added) keeps the number, the time and the name.
	again, err := svc.SendSale(ctx, connect.NewRequest(&posifacev1.SendSaleRequest{SaleId: first}))
	require.NoError(t, err)
	require.Equal(t, int32(1), again.Msg.Sale.QueueNo)
	require.Equal(t, a.Msg.Sale.SentAt, again.Msg.Sale.SentAt)
	require.Equal(t, "Budi", again.Msg.Sale.OrderName)

	// Paying it later completes the same sale with its queue number.
	done, err := svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{
		SaleId: first, PaymentSource: posifacev1.PaymentSource_PAYMENT_SOURCE_CASH, PaidAmount: 20_000}))
	require.NoError(t, err)
	require.Equal(t, int32(1), done.Msg.Sale.QueueNo)

	// A sent order idle for days is still owed: the sweeper keeps it, while an
	// idle ordinary cart goes.
	idle := startDraft(t, svc, ctx)
	old := time.Now().Add(-72 * time.Hour)
	require.NoError(t, db.Model(&model.Sale{}).Where("id IN ?", []string{second, idle}).Update("updated_at", old).Error)
	n, err := salesvc.SweepStaleDrafts(context.Background(), db, 24*time.Hour)
	require.NoError(t, err)
	require.Equal(t, int64(1), n)
	var kept int64
	require.NoError(t, db.Model(&model.Sale{}).Where("id = ?", second).Count(&kept).Error)
	require.Equal(t, int64(1), kept)
}

func TestSendSale_Refusals(t *testing.T) {
	t.Parallel()
	svc, ctx, db, _ := newSaleSvc(t)
	restaurantShop(t, db, 0, common.CounterFlowPayLater)
	empty := startDraft(t, svc, ctx)
	_, err := svc.SendSale(ctx, connect.NewRequest(&posifacev1.SendSaleRequest{SaleId: empty}))
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
	require.Equal(t, "sale.cart_empty", tokenOf(err))

	_, err = svc.SendSale(ctx, connect.NewRequest(&posifacev1.SendSaleRequest{SaleId: empty, OrderName: strings.Repeat("a", 61)}))
	require.Equal(t, "sale.order_name_too_long", tokenOf(err))
}

// An open order is owed food, not an abandoned cart: the till cannot
// discard it (leaving the Kasir or switching warehouse used to).
// acceptance: RESTO-42
func TestDiscardSale_RefusesASentOrder(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	restaurantShop(t, db, 0, common.CounterFlowPayLater)
	id := cartOf(t, svc, ctx, db, ownerID, "ds-1", 20_000, 1)
	_, err := svc.SendSale(ctx, connect.NewRequest(&posifacev1.SendSaleRequest{SaleId: id}))
	require.NoError(t, err)
	_, err = svc.DiscardSale(ctx, connect.NewRequest(&posifacev1.DiscardSaleRequest{SaleId: id}))
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
	require.Equal(t, "sale.order_sent", tokenOf(err))
}
