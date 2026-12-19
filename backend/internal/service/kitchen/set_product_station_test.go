package kitchen_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// acceptance: RESTO-86
func TestSetProductStation_ADishOverridesItsCategory(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	food := e.category(t, "Makanan")
	e.station(t, "Dapur", posifacev1.StationPrinterKind_STATION_PRINTER_KIND_UNSPECIFIED, food)
	bar := e.station(t, "Bar", posifacev1.StationPrinterKind_STATION_PRINTER_KIND_UNSPECIFIED)
	tea := e.dish(t, "Teh Tarik", food)

	_, err := e.svc.SetProductStation(e.ctx, connect.NewRequest(&posifacev1.SetProductStationRequest{ProductId: tea, StationId: bar}))
	require.NoError(t, err)
	setup, err := e.svc.GetKitchenSetup(e.ctx, connect.NewRequest(&posifacev1.GetKitchenSetupRequest{}))
	require.NoError(t, err)
	require.Len(t, setup.Msg.Overrides, 1)
	require.Equal(t, "Teh Tarik", setup.Msg.Overrides[0].ProductName)
	e.send(t, e.ctx, line{tea, 1})
	require.Equal(t, "Bar", e.open(t)[0].StationName)

	// "" = follow the category again.
	_, err = e.svc.SetProductStation(e.ctx, connect.NewRequest(&posifacev1.SetProductStationRequest{ProductId: tea}))
	require.NoError(t, err)
	e.finish(t, e.open(t)[0].Id)
	e.send(t, e.ctx, line{tea, 1})
	require.Equal(t, "Dapur", e.open(t)[0].StationName)

	_, err = e.svc.SetProductStation(e.ctx, connect.NewRequest(&posifacev1.SetProductStationRequest{ProductId: tea, StationId: "00000000-0000-0000-0000-00000000beef"}))
	require.Equal(t, "kitchen.station_not_found", tokenOf(err))
	_, err = e.svc.SetProductStation(e.ctx, connect.NewRequest(&posifacev1.SetProductStationRequest{ProductId: "00000000-0000-0000-0000-00000000beef"}))
	require.Equal(t, "kitchen.product_not_found", tokenOf(err))
}
