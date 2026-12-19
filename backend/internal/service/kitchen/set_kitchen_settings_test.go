package kitchen_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// acceptance: RESTO-95
func TestSetKitchenSettings_MinutesAndPrinting(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	// The defaults: print both, amber after 5 and red after 15 minutes.
	setup, err := e.svc.GetKitchenSetup(e.ctx, connect.NewRequest(&posifacev1.GetKitchenSetupRequest{}))
	require.NoError(t, err)
	s := setup.Msg.Settings
	require.True(t, s.PrintOnSend)
	require.True(t, s.PrintVoid)
	require.Equal(t, int32(5), s.WarnMinutes)
	require.Equal(t, int32(15), s.LateMinutes)

	r, err := e.svc.SetKitchenSettings(e.ctx, connect.NewRequest(&posifacev1.SetKitchenSettingsRequest{
		Settings: &posifacev1.KitchenSettings{PrintOnSend: false, PrintVoid: true, WarnMinutes: 8, LateMinutes: 20},
	}))
	require.NoError(t, err)
	require.Equal(t, int32(8), r.Msg.Settings.WarnMinutes)
	setup, err = e.svc.GetKitchenSetup(e.ctx, connect.NewRequest(&posifacev1.GetKitchenSetupRequest{}))
	require.NoError(t, err)
	require.False(t, setup.Msg.Settings.PrintOnSend)
	require.Equal(t, int32(20), setup.Msg.Settings.LateMinutes)

	for _, bad := range []*posifacev1.KitchenSettings{
		nil,
		{WarnMinutes: 0, LateMinutes: 15},
		{WarnMinutes: 15, LateMinutes: 15},
		{WarnMinutes: 5, LateMinutes: 999},
	} {
		_, err := e.svc.SetKitchenSettings(e.ctx, connect.NewRequest(&posifacev1.SetKitchenSettingsRequest{Settings: bad}))
		require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err))
		require.Equal(t, "kitchen.minutes_invalid", tokenOf(err))
	}
}
