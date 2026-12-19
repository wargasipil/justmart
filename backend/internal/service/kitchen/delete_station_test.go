package kitchen_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// acceptance: RESTO-95
func TestDeleteStation_NotWhileItHasOpenTickets(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	food := e.category(t, "Makanan")
	coffee := e.category(t, "Kopi")
	e.station(t, "Dapur", posifacev1.StationPrinterKind_STATION_PRINTER_KIND_UNSPECIFIED, food)
	bar := e.station(t, "Bar", posifacev1.StationPrinterKind_STATION_PRINTER_KIND_UNSPECIFIED, coffee)
	kopi := e.dish(t, "Es Kopi", coffee)
	sale := e.send(t, e.ctx, line{kopi, 1})

	_, err := e.svc.DeleteStation(e.ctx, connect.NewRequest(&posifacev1.DeleteStationRequest{Id: bar}))
	require.Equal(t, "kitchen.station_busy", tokenOf(err))

	e.finish(t, e.open(t)[0].Id)
	_, err = e.svc.DeleteStation(e.ctx, connect.NewRequest(&posifacev1.DeleteStationRequest{Id: bar}))
	require.NoError(t, err)
	setup, err := e.svc.GetKitchenSetup(e.ctx, connect.NewRequest(&posifacev1.GetKitchenSetupRequest{}))
	require.NoError(t, err)
	require.Len(t, setup.Msg.Stations, 1)
	// Its old ticket still names it; Kopi now goes to the first station.
	require.Equal(t, "Bar", e.saleTickets(t, sale.Id).Tickets[0].StationName)
	e.send(t, e.ctx, line{kopi, 1})
	require.Equal(t, "Dapur", e.open(t)[0].StationName)
	// The name is free again.
	e.station(t, "Bar", posifacev1.StationPrinterKind_STATION_PRINTER_KIND_UNSPECIFIED)
}
