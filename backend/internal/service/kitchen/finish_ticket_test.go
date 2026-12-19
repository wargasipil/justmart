package kitchen_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// acceptance: RESTO-91
func TestFinishTicket_OrderIsReadyThenServed(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	food := e.category(t, "Makanan")
	coffee := e.category(t, "Kopi")
	e.station(t, "Dapur", posifacev1.StationPrinterKind_STATION_PRINTER_KIND_UNSPECIFIED, food)
	e.station(t, "Bar", posifacev1.StationPrinterKind_STATION_PRINTER_KIND_UNSPECIFIED, coffee)
	nasi := e.dish(t, "Nasi Goreng", food)
	kopi := e.dish(t, "Es Kopi", coffee)
	sale := e.send(t, e.ctx, line{nasi, 1}, line{kopi, 1})
	ts := e.saleTickets(t, sale.Id)
	require.Equal(t, posifacev1.KitchenStatus_KITCHEN_STATUS_IN_KITCHEN, ts.Status)

	// Serving before the kitchen is done is refused.
	_, err := e.svc.MarkServed(e.ctx, connect.NewRequest(&posifacev1.MarkServedRequest{SaleId: sale.Id}))
	require.Equal(t, "kitchen.not_ready", tokenOf(err))

	// Selesai on one station: still Di dapur. On both: Siap.
	done := e.finish(t, ts.Tickets[0].Id)
	require.Equal(t, posifacev1.TicketStatus_TICKET_STATUS_DONE, done.Status)
	require.NotZero(t, done.DoneAt)
	require.NotEmpty(t, done.DoneByName)
	require.Equal(t, posifacev1.KitchenStatus_KITCHEN_STATUS_IN_KITCHEN, e.saleTickets(t, sale.Id).Status)
	e.finish(t, ts.Tickets[1].Id)
	require.Equal(t, posifacev1.KitchenStatus_KITCHEN_STATUS_READY, e.saleTickets(t, sale.Id).Status)
	// Finishing again is a no-op (two screens may tap the same card).
	again := e.finish(t, ts.Tickets[1].Id)
	require.Equal(t, posifacev1.TicketStatus_TICKET_STATUS_DONE, again.Status)

	// The order reads Siap on the order list too.
	got, err := e.sales.GetSale(e.ctx, connect.NewRequest(&posifacev1.GetSaleRequest{Id: sale.Id}))
	require.NoError(t, err)
	require.Equal(t, posifacev1.KitchenStatus_KITCHEN_STATUS_READY, got.Msg.Sale.KitchenStatus)

	// A dish added later: Di dapur again until that round is done.
	_, err = e.sales.SetItemQuantity(e.ctx, connect.NewRequest(&posifacev1.SetItemQuantityRequest{SaleId: sale.Id, ItemId: sale.Items[0].Id, Qty: 2}))
	require.NoError(t, err)
	_, err = e.sales.SendSale(e.ctx, connect.NewRequest(&posifacev1.SendSaleRequest{SaleId: sale.Id}))
	require.NoError(t, err)
	require.Equal(t, posifacev1.KitchenStatus_KITCHEN_STATUS_IN_KITCHEN, e.saleTickets(t, sale.Id).Status)
	open := e.open(t)
	require.Len(t, open, 1)
	require.Equal(t, int32(2), open[0].Round)
	e.finish(t, open[0].Id)
	require.Equal(t, posifacev1.KitchenStatus_KITCHEN_STATUS_READY, e.saleTickets(t, sale.Id).Status)
}

// A station that only prints (no "Layar dapur") never holds an order in the
// kitchen: its tickets are not on the screen.
func TestFinishTicket_PrintOnlyStationIsNotTracked(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	coffee := e.category(t, "Kopi")
	r, err := e.svc.CreateStation(e.ctx, connect.NewRequest(&posifacev1.CreateStationRequest{
		Name: "Bar", PrinterKind: posifacev1.StationPrinterKind_STATION_PRINTER_KIND_RECEIPT, ShowOnScreen: false, CategoryIds: []string{coffee},
	}))
	require.NoError(t, err)
	require.False(t, r.Msg.Station.ShowOnScreen)
	kopi := e.dish(t, "Es Kopi", coffee)
	sale := e.send(t, e.ctx, line{kopi, 1})
	require.Empty(t, e.open(t))
	ts := e.saleTickets(t, sale.Id)
	require.Len(t, ts.Tickets, 1)
	require.False(t, ts.Tickets[0].OnScreen)
	require.Equal(t, posifacev1.KitchenStatus_KITCHEN_STATUS_UNSPECIFIED, ts.Status)
	_, err = e.svc.ReopenTicket(e.ctx, connect.NewRequest(&posifacev1.ReopenTicketRequest{Id: ts.Tickets[0].Id}))
	require.Equal(t, "kitchen.not_on_screen", tokenOf(err))
}

func TestFinishTicket_UnknownTicket(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	_, err := e.svc.FinishTicket(e.ctx, connect.NewRequest(&posifacev1.FinishTicketRequest{Id: "00000000-0000-0000-0000-00000000dead"}))
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(err))
	require.Equal(t, "kitchen.ticket_not_found", tokenOf(err))
	_ = common.RoleKitchen
}
