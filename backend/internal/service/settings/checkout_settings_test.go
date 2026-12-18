package settings_test

import (
	"context"
	"errors"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	settingsifacev1 "github.com/justmart/backend/gen/settings_iface/v1"
	"github.com/justmart/backend/internal/service/servicetest"
	settingssvc "github.com/justmart/backend/internal/service/settings"
)

// The restaurant's "Servis & pembayaran" (card R3): no service charge and
// Bayar dulu until the owner sets them; a rate is 0..100% in basis points.
// acceptance: RESTO-36
func TestCheckoutSettings_DefaultsAndSave(t *testing.T) {
	t.Parallel()
	svc := settingssvc.NewSettingsService(servicetest.NewDB(t, servicetest.NewConfig(t)))
	ctx := context.Background()

	got, err := svc.GetCheckoutSettings(ctx, connect.NewRequest(&settingsifacev1.GetCheckoutSettingsRequest{}))
	require.NoError(t, err)
	require.Zero(t, got.Msg.Settings.ServiceChargeBp)
	require.Equal(t, settingsifacev1.CounterFlow_COUNTER_FLOW_PAY_FIRST, got.Msg.Settings.CounterFlow)

	set, err := svc.SetCheckoutSettings(ctx, connect.NewRequest(&settingsifacev1.SetCheckoutSettingsRequest{
		Settings: &settingsifacev1.CheckoutSettings{ServiceChargeBp: 750, CounterFlow: settingsifacev1.CounterFlow_COUNTER_FLOW_PAY_LATER},
	}))
	require.NoError(t, err)
	require.Equal(t, int32(750), set.Msg.Settings.ServiceChargeBp)
	require.Equal(t, settingsifacev1.CounterFlow_COUNTER_FLOW_PAY_LATER, set.Msg.Settings.CounterFlow)

	again, err := svc.GetCheckoutSettings(ctx, connect.NewRequest(&settingsifacev1.GetCheckoutSettingsRequest{}))
	require.NoError(t, err)
	require.Equal(t, int32(750), again.Msg.Settings.ServiceChargeBp)
	require.Equal(t, settingsifacev1.CounterFlow_COUNTER_FLOW_PAY_LATER, again.Msg.Settings.CounterFlow)

	for _, bp := range []int32{-1, 10001} {
		_, err := svc.SetCheckoutSettings(ctx, connect.NewRequest(&settingsifacev1.SetCheckoutSettingsRequest{
			Settings: &settingsifacev1.CheckoutSettings{ServiceChargeBp: bp},
		}))
		require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err))
		var ce *connect.Error
		require.True(t, errors.As(err, &ce))
		require.Equal(t, "settings.service_charge_invalid", ce.Message())
	}
	_, err = svc.SetCheckoutSettings(ctx, connect.NewRequest(&settingsifacev1.SetCheckoutSettingsRequest{
		Settings: &settingsifacev1.CheckoutSettings{CounterFlow: settingsifacev1.CounterFlow(9)},
	}))
	require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err))
}
