package settings_test

import (
	"context"
	"errors"
	"strings"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	settingsifacev1 "github.com/justmart/backend/gen/settings_iface/v1"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/servicetest"
	settingssvc "github.com/justmart/backend/internal/service/settings"
)

// UpdateSettings upserts the threshold and echoes it back in the response. A
// second call updates the same key (OnConflict DO UPDATE), so the latest value
// wins — verified by re-reading via GetSettings.
func TestUpdateSettings_Upsert(t *testing.T) {
	t.Parallel()
	svc := settingssvc.NewSettingsService(servicetest.NewDB(t, servicetest.NewConfig(t)))

	resp, err := svc.UpdateSettings(context.Background(), connect.NewRequest(&settingsifacev1.UpdateSettingsRequest{
		LowStockThreshold: 5,
	}))
	require.NoError(t, err)
	require.NotNil(t, resp.Msg.Settings)
	require.Equal(t, int32(5), resp.Msg.Settings.LowStockThreshold)

	// Update the same key again — the conflict clause overwrites it.
	resp2, err := svc.UpdateSettings(context.Background(), connect.NewRequest(&settingsifacev1.UpdateSettingsRequest{
		LowStockThreshold: 25,
	}))
	require.NoError(t, err)
	require.Equal(t, int32(25), resp2.Msg.Settings.LowStockThreshold)

	got, err := svc.GetSettings(context.Background(), connect.NewRequest(&settingsifacev1.GetSettingsRequest{}))
	require.NoError(t, err)
	require.Equal(t, int32(25), got.Msg.Settings.LowStockThreshold)
}

// A zero threshold is valid (>= 0) and persists.
func TestUpdateSettings_ZeroAllowed(t *testing.T) {
	t.Parallel()
	svc := settingssvc.NewSettingsService(servicetest.NewDB(t, servicetest.NewConfig(t)))

	resp, err := svc.UpdateSettings(context.Background(), connect.NewRequest(&settingsifacev1.UpdateSettingsRequest{
		LowStockThreshold: 0,
	}))
	require.NoError(t, err)
	require.Equal(t, int32(0), resp.Msg.Settings.LowStockThreshold)
}

// A negative threshold is rejected with InvalidArgument before any DB write.
func TestUpdateSettings_NegativeRejected(t *testing.T) {
	t.Parallel()
	svc := settingssvc.NewSettingsService(servicetest.NewDB(t, servicetest.NewConfig(t)))

	_, err := svc.UpdateSettings(context.Background(), connect.NewRequest(&settingsifacev1.UpdateSettingsRequest{
		LowStockThreshold: -1,
	}))
	require.Error(t, err)
	require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err))
}

// The app title is trimmed, persisted, and readable back — it brands the tab
// title / sidebar / login screen. Passing "" clears the override.
func TestUpdateSettings_AppTitlePersistsAndClears(t *testing.T) {
	t.Parallel()
	svc := settingssvc.NewSettingsService(servicetest.NewDB(t, servicetest.NewConfig(t)))
	ctx := context.Background()

	resp, err := svc.UpdateSettings(ctx, connect.NewRequest(&settingsifacev1.UpdateSettingsRequest{
		LowStockThreshold: 10,
		AppTitle:          "  Toko Maju  ",
	}))
	require.NoError(t, err)
	require.Equal(t, "Toko Maju", resp.Msg.Settings.AppTitle)

	brand, err := svc.GetBranding(ctx, connect.NewRequest(&settingsifacev1.GetBrandingRequest{}))
	require.NoError(t, err)
	require.Equal(t, "Toko Maju", brand.Msg.AppTitle)

	// Empty clears it — the app falls back to the built-in brand.
	_, err = svc.UpdateSettings(ctx, connect.NewRequest(&settingsifacev1.UpdateSettingsRequest{
		LowStockThreshold: 10,
		AppTitle:          "",
	}))
	require.NoError(t, err)
	got, err := svc.GetSettings(ctx, connect.NewRequest(&settingsifacev1.GetSettingsRequest{}))
	require.NoError(t, err)
	require.Empty(t, got.Msg.Settings.AppTitle)
}

// An over-long title is rejected with a stable token, nothing is written.
func TestUpdateSettings_AppTitleTooLong(t *testing.T) {
	t.Parallel()
	svc := settingssvc.NewSettingsService(servicetest.NewDB(t, servicetest.NewConfig(t)))
	ctx := context.Background()

	_, err := svc.UpdateSettings(ctx, connect.NewRequest(&settingsifacev1.UpdateSettingsRequest{
		LowStockThreshold: 10,
		AppTitle:          strings.Repeat("x", settingssvc.MaxAppTitleLen+1),
	}))
	require.Error(t, err)
	require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err))
	var ce *connect.Error
	require.True(t, errors.As(err, &ce))
	require.Equal(t, "settings.app_title_too_long", ce.Message())

	got, err := svc.GetSettings(ctx, connect.NewRequest(&settingsifacev1.GetSettingsRequest{}))
	require.NoError(t, err)
	require.Empty(t, got.Msg.Settings.AppTitle)
}

// The business type is not a setting any more (config.yaml business.type):
// UpdateSettings keeps the type the shop runs, accepts an older client echoing
// that same type back, and refuses a request for another one.
// acceptance: PACK-6
func TestUpdateSettings_BusinessTypeLivesInConfig(t *testing.T) {
	t.Parallel()
	db := servicetest.NewDB(t, servicetest.NewConfig(t))
	require.NoError(t, common.SetBussinessType(context.Background(), db, common.BussinessTypePharmacyShop))
	svc := settingssvc.NewSettingsService(db)
	ctx := context.Background()

	// Threshold-only edit (UNSPECIFIED type) keeps the pharmacy type.
	resp, err := svc.UpdateSettings(ctx, connect.NewRequest(&settingsifacev1.UpdateSettingsRequest{
		LowStockThreshold: 7,
	}))
	require.NoError(t, err)
	require.Equal(t, settingsifacev1.BussinessType_BUSSINESS_TYPE_PHARMACY_SHOP, resp.Msg.Settings.BusinessType)

	// The old frontend sends the type it read: the same one is fine.
	_, err = svc.UpdateSettings(ctx, connect.NewRequest(&settingsifacev1.UpdateSettingsRequest{
		LowStockThreshold: 7,
		BusinessType:      settingsifacev1.BussinessType_BUSSINESS_TYPE_PHARMACY_SHOP,
	}))
	require.NoError(t, err)

	// Another type is refused and nothing changes.
	_, err = svc.UpdateSettings(ctx, connect.NewRequest(&settingsifacev1.UpdateSettingsRequest{
		LowStockThreshold: 9,
		BusinessType:      settingsifacev1.BussinessType_BUSSINESS_TYPE_RETAIL,
	}))
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
	var ce *connect.Error
	require.True(t, errors.As(err, &ce))
	require.Equal(t, "settings.business_type_in_config", ce.Message())
	mode, err := svc.GetBussinessSettings(ctx, connect.NewRequest(&settingsifacev1.GetBussinessSettingsRequest{}))
	require.NoError(t, err)
	require.Equal(t, settingsifacev1.BussinessType_BUSSINESS_TYPE_PHARMACY_SHOP, mode.Msg.Type)
	got, err := svc.GetSettings(ctx, connect.NewRequest(&settingsifacev1.GetSettingsRequest{}))
	require.NoError(t, err)
	require.Equal(t, int32(7), got.Msg.Settings.LowStockThreshold)

	// Nothing is written to the old app_settings row either.
	stored, err := common.LegacyStoredBusinessType(ctx, db)
	require.NoError(t, err)
	require.Zero(t, stored)
}

// An unknown business type value is rejected with a stable token.
func TestUpdateSettings_UnknownBusinessType(t *testing.T) {
	t.Parallel()
	svc := settingssvc.NewSettingsService(servicetest.NewDB(t, servicetest.NewConfig(t)))

	_, err := svc.UpdateSettings(context.Background(), connect.NewRequest(&settingsifacev1.UpdateSettingsRequest{
		LowStockThreshold: 10,
		BusinessType:      settingsifacev1.BussinessType(99),
	}))
	require.Error(t, err)
	require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err))
	var ce *connect.Error
	require.True(t, errors.As(err, &ce))
	require.Equal(t, "settings.business_type_invalid", ce.Message())
}

// RefundWindowDays is persisted and readable.
func TestUpdateSettings_RefundWindowDays(t *testing.T) {
	t.Parallel()
	svc := settingssvc.NewSettingsService(servicetest.NewDB(t, servicetest.NewConfig(t)))
	ctx := context.Background()

	// Set to 14 and read back.
	resp, err := svc.UpdateSettings(ctx, connect.NewRequest(&settingsifacev1.UpdateSettingsRequest{
		LowStockThreshold: 10,
		RefundWindowDays:  14,
	}))
	require.NoError(t, err)
	require.Equal(t, int32(14), resp.Msg.Settings.RefundWindowDays)

	got, err := svc.GetSettings(ctx, connect.NewRequest(&settingsifacev1.GetSettingsRequest{}))
	require.NoError(t, err)
	require.Equal(t, int32(14), got.Msg.Settings.RefundWindowDays)

	// Set to 0 (unlimited) — valid.
	resp2, err := svc.UpdateSettings(ctx, connect.NewRequest(&settingsifacev1.UpdateSettingsRequest{
		LowStockThreshold: 10,
		RefundWindowDays:  0,
	}))
	require.NoError(t, err)
	require.Equal(t, int32(0), resp2.Msg.Settings.RefundWindowDays)

	got2, err := svc.GetSettings(ctx, connect.NewRequest(&settingsifacev1.GetSettingsRequest{}))
	require.NoError(t, err)
	require.Equal(t, int32(0), got2.Msg.Settings.RefundWindowDays)
}

// A negative refund window is rejected with a stable token.
func TestUpdateSettings_RefundWindowDaysNegative(t *testing.T) {
	t.Parallel()
	svc := settingssvc.NewSettingsService(servicetest.NewDB(t, servicetest.NewConfig(t)))

	_, err := svc.UpdateSettings(context.Background(), connect.NewRequest(&settingsifacev1.UpdateSettingsRequest{
		LowStockThreshold: 10,
		RefundWindowDays:  -1,
	}))
	require.Error(t, err)
	require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err))
	var ce *connect.Error
	require.True(t, errors.As(err, &ce))
	require.Equal(t, "settings.refund_window_negative", ce.Message())
}
