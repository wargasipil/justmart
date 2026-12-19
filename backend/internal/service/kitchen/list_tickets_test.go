package kitchen_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// acceptance: RESTO-86
func TestListTickets_OneTicketPerStationRoutedByCategory(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	food := e.category(t, "Makanan")
	coffee := e.category(t, "Kopi")
	nasi := e.dish(t, "Nasi Goreng", food)
	kopi := e.dish(t, "Es Kopi Susu", coffee)
	tea := e.dish(t, "Teh Tarik", food) // a drink in the food category: overridden

	// No station yet: everything is one "Dapur" ticket on the screen.
	first := e.send(t, e.ctx, line{nasi, 1})
	open := e.open(t)
	require.Len(t, open, 1)
	require.Equal(t, "Dapur", open[0].StationName)
	require.Empty(t, open[0].StationId)
	require.Equal(t, first.Id, open[0].SaleId)
	e.finish(t, open[0].Id)

	dapur := e.station(t, "Dapur", posifacev1.StationPrinterKind_STATION_PRINTER_KIND_UNSPECIFIED, food)
	bar := e.station(t, "Bar", posifacev1.StationPrinterKind_STATION_PRINTER_KIND_UNSPECIFIED, coffee)
	_, err := e.svc.SetProductStation(e.ctx, connect.NewRequest(&posifacev1.SetProductStationRequest{ProductId: tea, StationId: bar}))
	require.NoError(t, err)

	sale := e.send(t, e.ctx, line{nasi, 2}, line{kopi, 4}, line{tea, 1})
	r, err := e.svc.ListTickets(e.ctx, connect.NewRequest(&posifacev1.ListTicketsRequest{}))
	require.NoError(t, err)
	require.Equal(t, []string{"Dapur", "Bar"}, names(r.Msg.Tickets))
	require.Equal(t, int32(1), r.Msg.OpenByStation[dapur])
	require.Equal(t, int32(1), r.Msg.OpenByStation[bar])
	require.Equal(t, int32(3), r.Msg.TicketsToday) // the first order's too
	d, b := r.Msg.Tickets[0], r.Msg.Tickets[1]
	require.Equal(t, sale.Id, d.SaleId)
	require.Len(t, d.Lines, 1)
	require.Equal(t, "Nasi Goreng", d.Lines[0].ProductName)
	require.Equal(t, int32(2), d.Lines[0].Qty)
	require.Len(t, b.Lines, 2)
	require.Equal(t, "Es Kopi Susu", b.Lines[0].ProductName)
	require.Equal(t, "Teh Tarik", b.Lines[1].ProductName)
	require.Equal(t, sale.QueueNo, b.QueueNo)
	require.Equal(t, posifacev1.OrderType_ORDER_TYPE_DINE_IN, b.OrderType)

	// One station only (the chip).
	only, err := e.svc.ListTickets(e.ctx, connect.NewRequest(&posifacev1.ListTicketsRequest{StationId: bar}))
	require.NoError(t, err)
	require.Len(t, only.Msg.Tickets, 1)
	require.Equal(t, int32(1), only.Msg.Total)

	// Done tickets ("Selesai tadi"): the latest done first.
	e.finish(t, d.Id)
	done, err := e.svc.ListTickets(e.ctx, connect.NewRequest(&posifacev1.ListTicketsRequest{Status: posifacev1.TicketStatus_TICKET_STATUS_DONE}))
	require.NoError(t, err)
	require.Len(t, done.Msg.Tickets, 2)
	require.Equal(t, d.Id, done.Msg.Tickets[0].Id)
}

// acceptance: RESTO-87
func TestListTickets_DishesAddedLaterAreRoundTwo(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	nasi := e.dish(t, "Nasi Goreng", "")
	sale := e.send(t, e.ctx, line{nasi, 2})
	// One more portion and a second send: only the new portion, Ronde 2.
	_, err := e.sales.SetItemQuantity(e.ctx, connect.NewRequest(&posifacev1.SetItemQuantityRequest{SaleId: sale.Id, ItemId: sale.Items[0].Id, Qty: 3}))
	require.NoError(t, err)
	_, err = e.sales.SendSale(e.ctx, connect.NewRequest(&posifacev1.SendSaleRequest{SaleId: sale.Id}))
	require.NoError(t, err)
	// Nothing new: no third ticket.
	_, err = e.sales.SendSale(e.ctx, connect.NewRequest(&posifacev1.SendSaleRequest{SaleId: sale.Id}))
	require.NoError(t, err)
	ts := e.saleTickets(t, sale.Id).Tickets
	require.Len(t, ts, 2)
	require.Equal(t, int32(1), ts[0].Round)
	require.Equal(t, int32(2), ts[0].Lines[0].Qty)
	require.Equal(t, int32(2), ts[1].Round)
	require.Equal(t, int32(1), ts[1].Lines[0].Qty)
	require.NotEmpty(t, ts[1].WaiterName) // who took the order, frozen on the ticket
}

// A pharmacy or shop never writes tickets (the API itself is restaurant only:
// business/gate.go).
func TestListTickets_NoTicketsOutsideARestaurant(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	nasi := e.dish(t, "Nasi Goreng", "")
	st, err := e.sales.StartSale(e.ctx, connect.NewRequest(&posifacev1.StartSaleRequest{}))
	require.NoError(t, err)
	_, err = e.sales.AddItem(e.ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: st.Msg.Sale.Id, ProductId: nasi, Qty: 1}))
	require.NoError(t, err)
	require.NoError(t, common.SetBussinessType(e.ctx, e.db, common.BussinessTypeRetail))
	_, err = e.sales.CompleteSale(e.ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: st.Msg.Sale.Id, PaymentSource: posifacev1.PaymentSource_PAYMENT_SOURCE_NON_CASH}))
	require.NoError(t, err)
	require.Empty(t, e.open(t))
}
