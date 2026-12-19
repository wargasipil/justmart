package kitchen_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// acceptance: RESTO-95
func TestCreateStation_ChecksAndTakesItsCategories(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	food := e.category(t, "Makanan")
	snack := e.category(t, "Camilan")
	dapur := e.station(t, "Dapur", posifacev1.StationPrinterKind_STATION_PRINTER_KIND_RECEIPT, food, snack)

	// A LAN printer without a port gets ESC/POS's 9100.
	r, err := e.svc.CreateStation(e.ctx, connect.NewRequest(&posifacev1.CreateStationRequest{
		Name: "  Bar  ", PrinterKind: posifacev1.StationPrinterKind_STATION_PRINTER_KIND_LAN, PrinterAddress: "192.168.1.40",
		ShowOnScreen: true, CategoryIds: []string{snack},
	}))
	require.NoError(t, err)
	require.Equal(t, "Bar", r.Msg.Station.Name)
	require.Equal(t, "192.168.1.40:9100", r.Msg.Station.PrinterAddress)
	require.Equal(t, []string{snack}, r.Msg.Station.CategoryIds)
	require.Equal(t, int32(2), r.Msg.Station.SortOrder)

	// Camilan moved to Bar: Dapur keeps only Makanan.
	setup, err := e.svc.GetKitchenSetup(e.ctx, connect.NewRequest(&posifacev1.GetKitchenSetupRequest{}))
	require.NoError(t, err)
	require.Len(t, setup.Msg.Stations, 2)
	require.Equal(t, dapur, setup.Msg.Stations[0].Id)
	require.Equal(t, []string{food}, setup.Msg.Stations[0].CategoryIds)

	cases := []struct {
		req   *posifacev1.CreateStationRequest
		token string
	}{
		{&posifacev1.CreateStationRequest{Name: " "}, "kitchen.name_required"},
		{&posifacev1.CreateStationRequest{Name: "dapur"}, "kitchen.name_taken"},
		{&posifacev1.CreateStationRequest{Name: "Pastry", PrinterKind: posifacev1.StationPrinterKind_STATION_PRINTER_KIND_LAN}, "kitchen.printer_required"},
		{&posifacev1.CreateStationRequest{Name: "Pastry", PrinterKind: posifacev1.StationPrinterKind_STATION_PRINTER_KIND_LAN, PrinterAddress: ":9100"}, "kitchen.address_invalid"},
		{&posifacev1.CreateStationRequest{Name: "Pastry", PrinterKind: posifacev1.StationPrinterKind_STATION_PRINTER_KIND_DEVICE}, "kitchen.printer_required"},
		{&posifacev1.CreateStationRequest{Name: "Pastry", CategoryIds: []string{"00000000-0000-0000-0000-00000000cafe"}}, "kitchen.category_invalid"},
	}
	for _, c := range cases {
		_, err := e.svc.CreateStation(e.ctx, connect.NewRequest(c.req))
		require.Equal(t, c.token, tokenOf(err), c.req.Name)
	}
}
