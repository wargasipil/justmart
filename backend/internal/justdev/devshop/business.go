package devshop

import (
	"context"

	settingsv1 "github.com/justmart/backend/gen/settings_iface/v1"
	"github.com/justmart/backend/internal/justdev"
)

// SetBusinessType is the ONE place the dev shop's business type is applied.
// The type lives only in the DEV config (`business: {type: ...}`, written by
// env.Save from env.State.Type): the server reads it at start, and Seed saves
// it before it boots the shop, so the shop already runs as that type here.
// This only records it again and sets the shop's title (Pengaturan has no
// business mode any more).
func SetBusinessType(ctx context.Context, owner *api, env *justdev.DevEnv, typ, title string) error {
	if _, err := owner.Settings.UpdateSettings(ctx, req(&settingsv1.UpdateSettingsRequest{
		LowStockThreshold: 10, AppTitle: title, RefundWindowDays: 7,
	})); err != nil {
		return err
	}
	env.State.Type = typ
	return env.Save()
}
