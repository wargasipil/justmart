package settings

import (
	"connectrpc.com/connect"

	settingsifacev1 "github.com/justmart/backend/gen/settings_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/service/common"
)

// The settings service's typed errors (docs/errors.md, card E5): the token
// stays the Connect message; the detail is SettingsServiceErr or a shared
// CommonErr. Field names follow the token catalog (low_stock_threshold,
// refund_window_days, app_title, business_type, token, service_charge).

func settingsErr(code connect.Code, token string, e *settingsifacev1.SettingsServiceErr) *connect.Error {
	return errs.New(code, token, e)
}

func errUpdateNotSupported() *connect.Error {
	return settingsErr(connect.CodeFailedPrecondition, "settings.update_not_supported", &settingsifacev1.SettingsServiceErr{
		Error: &settingsifacev1.SettingsServiceErr_UpdateNotSupported{UpdateNotSupported: &settingsifacev1.UpdateNotSupportedErr{}},
	})
}

// businessTypeWord is config.yaml's word for a stored business type.
func businessTypeWord(bt int32) string {
	switch bt {
	case common.BussinessTypePharmacyShop:
		return "pharmacy"
	case common.BussinessTypeRestaurant:
		return "restaurant"
	default:
		return "retail"
	}
}
