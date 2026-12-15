package settings_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	settingsifacev1 "github.com/justmart/backend/gen/settings_iface/v1"
	"github.com/justmart/backend/internal/service/servicetest"
	settingssvc "github.com/justmart/backend/internal/service/settings"
)

// A shop that never touched the switch keeps the prescription gate on; the
// owner can switch it off and every role reads the answer through
// GetBussinessSettings (the cashier screen gates on it).
// acceptance: SET-1
func TestRequirePrescription_DefaultOnAndToggles(t *testing.T) {
	t.Parallel()
	svc := settingssvc.NewSettingsService(servicetest.NewDB(t, servicetest.NewConfig(t)))
	ctx := context.Background()

	got, err := svc.GetSettings(ctx, connect.NewRequest(&settingsifacev1.GetSettingsRequest{}))
	require.NoError(t, err)
	require.True(t, got.Msg.Settings.RequirePrescription)

	off := false
	resp, err := svc.UpdateSettings(ctx, connect.NewRequest(&settingsifacev1.UpdateSettingsRequest{
		LowStockThreshold: 10, RefundWindowDays: 7, RequirePrescription: &off,
	}))
	require.NoError(t, err)
	require.False(t, resp.Msg.Settings.RequirePrescription)

	biz, err := svc.GetBussinessSettings(ctx, connect.NewRequest(&settingsifacev1.GetBussinessSettingsRequest{}))
	require.NoError(t, err)
	require.False(t, biz.Msg.RequirePrescription)

	on := true
	_, err = svc.UpdateSettings(ctx, connect.NewRequest(&settingsifacev1.UpdateSettingsRequest{
		LowStockThreshold: 10, RefundWindowDays: 7, RequirePrescription: &on,
	}))
	require.NoError(t, err)
	got, err = svc.GetSettings(ctx, connect.NewRequest(&settingsifacev1.GetSettingsRequest{}))
	require.NoError(t, err)
	require.True(t, got.Msg.Settings.RequirePrescription)
}

// A save that does not carry the switch (the old frontend's General form)
// leaves it as it was instead of switching it off by omission.
// acceptance: SET-3
func TestRequirePrescription_UnsetLeavesItAlone(t *testing.T) {
	t.Parallel()
	svc := settingssvc.NewSettingsService(servicetest.NewDB(t, servicetest.NewConfig(t)))
	ctx := context.Background()

	off := false
	_, err := svc.UpdateSettings(ctx, connect.NewRequest(&settingsifacev1.UpdateSettingsRequest{
		LowStockThreshold: 10, RefundWindowDays: 7, RequirePrescription: &off,
	}))
	require.NoError(t, err)
	resp, err := svc.UpdateSettings(ctx, connect.NewRequest(&settingsifacev1.UpdateSettingsRequest{
		LowStockThreshold: 12, RefundWindowDays: 7,
	}))
	require.NoError(t, err)
	require.False(t, resp.Msg.Settings.RequirePrescription)
	require.Equal(t, int32(12), resp.Msg.Settings.LowStockThreshold)
}
