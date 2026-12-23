package settings_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	settingsifacev1 "github.com/justmart/backend/gen/settings_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/servicetest"
	settingssvc "github.com/justmart/backend/internal/service/settings"
)

// Typed errors (docs/errors.md, card E5): Pengaturan refusals carry the field
// and its limit, the shop's business type, and what is wrong with a receipt
// logo.
// acceptance: ERR-47
func TestTypedErrors_SettingsRefusalsCarryData(t *testing.T) {
	t.Parallel()
	db := servicetest.NewDB(t, servicetest.NewConfig(t))
	svc := settingssvc.NewSettingsService(db)
	ctx := context.Background()

	long := ""
	for i := 0; i < 61; i++ {
		long += "a"
	}
	_, err := svc.UpdateSettings(ctx, connect.NewRequest(&settingsifacev1.UpdateSettingsRequest{AppTitle: long}))
	require.Equal(t, "settings.app_title_too_long", errs.Token(err))
	f := errs.CommonOf(err).GetInvalidField()
	require.Equal(t, "app_title", f.GetField())
	require.Equal(t, "max_len", f.GetRule())
	require.EqualValues(t, settingssvc.MaxAppTitleLen, f.GetMax())

	_, err = svc.UpdateSettings(ctx, connect.NewRequest(&settingsifacev1.UpdateSettingsRequest{LowStockThreshold: -1}))
	require.Equal(t, "low_stock_threshold", errs.CommonOf(err).GetInvalidField().GetField())

	// Another business type than the shop's: the shop's type, in config words.
	require.NoError(t, common.SetBussinessType(ctx, db, common.BussinessTypePharmacyShop))
	_, err = svc.UpdateSettings(ctx, connect.NewRequest(&settingsifacev1.UpdateSettingsRequest{BusinessType: settingsifacev1.BussinessType_BUSSINESS_TYPE_RETAIL}))
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
	d, ok := errs.Detail[*settingsifacev1.SettingsServiceErr](err)
	require.True(t, ok)
	require.Equal(t, "pharmacy", d.GetBusinessTypeInConfig().GetBusinessType())

	// Service charge over 100%: the limit in percent.
	_, err = svc.SetCheckoutSettings(ctx, connect.NewRequest(&settingsifacev1.SetCheckoutSettingsRequest{Settings: &settingsifacev1.CheckoutSettings{ServiceChargeBp: 10001}}))
	f = errs.CommonOf(err).GetInvalidField()
	require.Equal(t, "service_charge", f.GetField())
	require.EqualValues(t, 100, f.GetMax())

	// A receipt logo that is not an image.
	_, err = svc.UploadReceiptLogo(ctx, connect.NewRequest(&settingsifacev1.UploadReceiptLogoRequest{Image: []byte("not an image")}))
	require.Equal(t, "receipt_logo.not_an_image", errs.Token(err))
	d, _ = errs.Detail[*settingsifacev1.SettingsServiceErr](err)
	require.NotNil(t, d.GetLogoNotImage())
}
