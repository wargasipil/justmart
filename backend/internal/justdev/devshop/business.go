package devshop

import (
	"context"

	settingsv1 "github.com/justmart/backend/gen/settings_iface/v1"
	"github.com/justmart/backend/internal/justdev"
)

// SetBusinessType is the ONE place the dev shop's business type is applied, so
// the business-packs work (P0) can switch it to config-only by editing this
// function alone. Today it does both:
//   - the DB setting the app reads now (Pengaturan's business mode, via
//     UpdateSettings), and
//   - `business: {type: ...}` in the DEV config (env.State.Type, written by
//     Save), which P0's server will read.
func SetBusinessType(ctx context.Context, owner *api, env *justdev.DevEnv, typ, title string) error {
	bt := settingsv1.BussinessType_BUSSINESS_TYPE_RETAIL
	if typ == justdev.TypePharmacy {
		bt = settingsv1.BussinessType_BUSSINESS_TYPE_PHARMACY_SHOP
	}
	if _, err := owner.Settings.UpdateSettings(ctx, req(&settingsv1.UpdateSettingsRequest{
		LowStockThreshold: 10, AppTitle: title, BusinessType: bt, RefundWindowDays: 7,
	})); err != nil {
		return err
	}
	env.State.Type = typ
	return env.Save()
}
