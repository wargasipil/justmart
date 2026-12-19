package kitchen_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// acceptance: RESTO-95
func TestUpdateStation_ChangesPrinterScreenAndCategories(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	food := e.category(t, "Makanan")
	coffee := e.category(t, "Kopi")
	e.station(t, "Dapur", posifacev1.StationPrinterKind_STATION_PRINTER_KIND_UNSPECIFIED, food)
	bar := e.station(t, "Bar", posifacev1.StationPrinterKind_STATION_PRINTER_KIND_UNSPECIFIED)
	r, err := e.svc.UpdateStation(e.ctx, connect.NewRequest(&posifacev1.UpdateStationRequest{
		Id: bar, Name: "Bar kopi", PrinterKind: posifacev1.StationPrinterKind_STATION_PRINTER_KIND_DEVICE,
		PrinterDeviceId: "pc-dapur", PrinterName: "Xprinter XP-58", ShowOnScreen: false, CategoryIds: []string{coffee},
	}))
	require.NoError(t, err)
	st := r.Msg.Station
	require.Equal(t, "Bar kopi", st.Name)
	require.Equal(t, posifacev1.StationPrinterKind_STATION_PRINTER_KIND_DEVICE, st.PrinterKind)
	require.Equal(t, "Xprinter XP-58", st.PrinterName)
	require.False(t, st.ShowOnScreen)
	require.Equal(t, []string{coffee}, st.CategoryIds)

	_, err = e.svc.UpdateStation(e.ctx, connect.NewRequest(&posifacev1.UpdateStationRequest{Id: bar, Name: "DAPUR"}))
	require.Equal(t, connect.CodeAlreadyExists, connect.CodeOf(err))
	require.Equal(t, "kitchen.name_taken", tokenOf(err))
	_, err = e.svc.UpdateStation(e.ctx, connect.NewRequest(&posifacev1.UpdateStationRequest{Id: "00000000-0000-0000-0000-00000000beef", Name: "X"}))
	require.Equal(t, "kitchen.station_not_found", tokenOf(err))
}
