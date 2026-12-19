package kitchen_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// acceptance: RESTO-91
func TestMarkServed_OnlyASiapOrder(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	nasi := e.dish(t, "Nasi Goreng", "")
	sale := e.send(t, e.ctx, line{nasi, 1})
	_, err := e.svc.MarkServed(e.ctx, connect.NewRequest(&posifacev1.MarkServedRequest{SaleId: sale.Id}))
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
	require.Equal(t, "kitchen.not_ready", tokenOf(err))

	e.finish(t, e.open(t)[0].Id)
	r, err := e.svc.MarkServed(e.ctx, connect.NewRequest(&posifacev1.MarkServedRequest{SaleId: sale.Id}))
	require.NoError(t, err)
	require.Equal(t, posifacev1.KitchenStatus_KITCHEN_STATUS_SERVED, r.Msg.Status)
	require.Equal(t, posifacev1.KitchenStatus_KITCHEN_STATUS_SERVED, e.saleTickets(t, sale.Id).Status)
	got, err := e.sales.GetSale(e.ctx, connect.NewRequest(&posifacev1.GetSaleRequest{Id: sale.Id}))
	require.NoError(t, err)
	require.NotZero(t, got.Msg.Sale.ServedAt)
	require.Equal(t, posifacev1.KitchenStatus_KITCHEN_STATUS_SERVED, got.Msg.Sale.KitchenStatus)

	// Already Diantar: not again.
	_, err = e.svc.MarkServed(e.ctx, connect.NewRequest(&posifacev1.MarkServedRequest{SaleId: sale.Id}))
	require.Equal(t, "kitchen.not_ready", tokenOf(err))
	_, err = e.svc.MarkServed(e.ctx, connect.NewRequest(&posifacev1.MarkServedRequest{SaleId: "00000000-0000-0000-0000-00000000beef"}))
	require.Equal(t, "sale.not_found", tokenOf(err))
}
