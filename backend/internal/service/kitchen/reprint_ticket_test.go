package kitchen_test

import (
	"strings"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// acceptance: RESTO-93
func TestReprintTicket_PrintsInTheBackgroundAndAgainOnDemand(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	food := e.category(t, "Makanan")
	coffee := e.category(t, "Kopi")
	e.station(t, "Dapur", posifacev1.StationPrinterKind_STATION_PRINTER_KIND_LAN, food)
	e.station(t, "Bar", posifacev1.StationPrinterKind_STATION_PRINTER_KIND_UNSPECIFIED, coffee) // screen only
	nasi := e.dish(t, "Nasi Goreng", food)
	kopi := e.dish(t, "Es Kopi", coffee)
	sale := e.send(t, e.ctx, line{nasi, 2}, line{kopi, 1})

	ts := e.saleTickets(t, sale.Id).Tickets
	require.Equal(t, posifacev1.TicketPrintState_TICKET_PRINT_STATE_PENDING, ts[0].PrintState)
	require.Equal(t, posifacev1.TicketPrintState_TICKET_PRINT_STATE_NONE, ts[1].PrintState)

	// The background printer prints the pending one (the send never waited).
	n, err := e.svc.Printer().PrintPending(e.ctx)
	require.NoError(t, err)
	require.Equal(t, 1, n)
	jobs := e.printed.all()
	require.Len(t, jobs, 1)
	require.Equal(t, "Dapur", jobs[0].station)
	require.Contains(t, jobs[0].payload, "2x Nasi Goreng")
	require.NotContains(t, jobs[0].payload, "CETAK ULANG")
	ts = e.saleTickets(t, sale.Id).Tickets
	require.Equal(t, posifacev1.TicketPrintState_TICKET_PRINT_STATE_PRINTED, ts[0].PrintState)
	require.Equal(t, int32(1), ts[0].PrintCount)

	// Cetak ulang: printed again, marked on paper.
	r, err := e.svc.ReprintTicket(e.ctx, connect.NewRequest(&posifacev1.ReprintTicketRequest{Id: ts[0].Id}))
	require.NoError(t, err)
	require.Equal(t, int32(2), r.Msg.Ticket.PrintCount)
	jobs = e.printed.all()
	require.Len(t, jobs, 2)
	require.True(t, strings.Contains(jobs[1].payload, "CETAK ULANG"))

	// A station with no printer: kitchen.no_printer.
	_, err = e.svc.ReprintTicket(e.ctx, connect.NewRequest(&posifacev1.ReprintTicketRequest{Id: ts[1].Id}))
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
	require.Equal(t, "kitchen.no_printer", tokenOf(err))

	// A printer that does not answer: the ticket says FAILED and why; the
	// send itself had already gone through.
	e.printed.mu.Lock()
	e.printed.fail = errPrinterOff
	e.printed.mu.Unlock()
	_, err = e.svc.ReprintTicket(e.ctx, connect.NewRequest(&posifacev1.ReprintTicketRequest{Id: ts[0].Id}))
	require.Equal(t, connect.CodeUnavailable, connect.CodeOf(err))
	require.Equal(t, "kitchen.print_failed", tokenOf(err))
	ts = e.saleTickets(t, sale.Id).Tickets
	require.Equal(t, posifacev1.TicketPrintState_TICKET_PRINT_STATE_FAILED, ts[0].PrintState)
	require.Contains(t, ts[0].PrintError, "timeout")
}

// "Cetak tiket saat pesanan dikirim" off: tickets go to the screen only.
func TestReprintTicket_PrintingOffLeavesTicketsUnprinted(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	food := e.category(t, "Makanan")
	e.station(t, "Dapur", posifacev1.StationPrinterKind_STATION_PRINTER_KIND_RECEIPT, food)
	require.NoError(t, common.SetKitchenSettings(e.ctx, e.db, common.KitchenSettings{PrintOnSend: false, PrintVoid: true, WarnMin: 5, LateMin: 15}))
	nasi := e.dish(t, "Nasi Goreng", food)
	sale := e.send(t, e.ctx, line{nasi, 1})
	ts := e.saleTickets(t, sale.Id).Tickets
	require.Equal(t, posifacev1.TicketPrintState_TICKET_PRINT_STATE_NONE, ts[0].PrintState)
	n, err := e.svc.Printer().PrintPending(e.ctx)
	require.NoError(t, err)
	require.Zero(t, n)
	// Cetak ulang still works on demand.
	_, err = e.svc.ReprintTicket(e.ctx, connect.NewRequest(&posifacev1.ReprintTicketRequest{Id: ts[0].Id}))
	require.NoError(t, err)
	require.Len(t, e.printed.all(), 1)
}
