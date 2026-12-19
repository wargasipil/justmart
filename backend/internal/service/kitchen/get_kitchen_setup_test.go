package kitchen_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// acceptance: RESTO-96
func TestGetKitchenSetup_EveryRestaurantRoleReadsIt(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.station(t, "Dapur", posifacev1.StationPrinterKind_STATION_PRINTER_KIND_UNSPECIFIED)
	_, kctx := e.user(t, common.RoleKitchen, "Dapur")
	r, err := e.svc.GetKitchenSetup(kctx, connect.NewRequest(&posifacev1.GetKitchenSetupRequest{}))
	require.NoError(t, err)
	require.Len(t, r.Msg.Stations, 1)
	require.NotNil(t, r.Msg.Settings)
	require.Empty(t, r.Msg.Overrides)
}
