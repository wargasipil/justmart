package settings_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	settingsifacev1 "github.com/justmart/backend/gen/settings_iface/v1"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/servicetest"
	settingssvc "github.com/justmart/backend/internal/service/settings"
)

// With no app_settings row present, GetSettings returns the default low-stock
// threshold (10) via common.GetLowStockThreshold's record-not-found fallback,
// no app title, and the UNSPECIFIED (retail-behaving) business mode.
func TestGetSettings_DefaultWhenUnset(t *testing.T) {
	t.Parallel()
	svc := settingssvc.NewSettingsService(servicetest.NewDB(t, servicetest.NewConfig(t)))

	resp, err := svc.GetSettings(context.Background(), connect.NewRequest(&settingsifacev1.GetSettingsRequest{}))
	require.NoError(t, err)
	require.NotNil(t, resp.Msg.Settings)
	require.Equal(t, int32(10), resp.Msg.Settings.LowStockThreshold)
	require.Empty(t, resp.Msg.Settings.AppTitle)
	require.Equal(t, settingsifacev1.BussinessType_BUSSINESS_TYPE_UNSPECIFIED, resp.Msg.Settings.BusinessType)
}

// After UpdateSettings writes values, GetSettings reads them all back.
func TestGetSettings_ReflectsStoredValue(t *testing.T) {
	t.Parallel()
	db := servicetest.NewDB(t, servicetest.NewConfig(t))
	// The type comes from config.yaml (bound at boot), not from UpdateSettings.
	require.NoError(t, common.SetBussinessType(context.Background(), db, common.BussinessTypeRetail))
	svc := settingssvc.NewSettingsService(db)

	_, err := svc.UpdateSettings(context.Background(), connect.NewRequest(&settingsifacev1.UpdateSettingsRequest{
		LowStockThreshold: 42,
		AppTitle:          "Toko Maju",
		BusinessType:      settingsifacev1.BussinessType_BUSSINESS_TYPE_RETAIL,
	}))
	require.NoError(t, err)

	resp, err := svc.GetSettings(context.Background(), connect.NewRequest(&settingsifacev1.GetSettingsRequest{}))
	require.NoError(t, err)
	require.NotNil(t, resp.Msg.Settings)
	require.Equal(t, int32(42), resp.Msg.Settings.LowStockThreshold)
	require.Equal(t, "Toko Maju", resp.Msg.Settings.AppTitle)
	require.Equal(t, settingsifacev1.BussinessType_BUSSINESS_TYPE_RETAIL, resp.Msg.Settings.BusinessType)
}
