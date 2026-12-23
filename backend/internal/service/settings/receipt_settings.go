package settings

import (
	"context"

	"connectrpc.com/connect"

	settingsifacev1 "github.com/justmart/backend/gen/settings_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// GetReceiptSettings returns the printed-receipt header + footer (multi-line
// strings). Seeded at boot from config.yaml, so a booted server returns the
// effective values; editable here in Settings ▸ Printing.
func (s *SettingsService) GetReceiptSettings(
	ctx context.Context,
	_ *connect.Request[settingsifacev1.GetReceiptSettingsRequest],
) (*connect.Response[settingsifacev1.GetReceiptSettingsResponse], error) {
	header, footer, err := common.GetReceiptText(ctx, s.db)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	width, err := common.GetReceiptWidth(ctx, s.db)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	logoOn, err := common.GetReceiptLogoEnabled(ctx, s.db)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return connect.NewResponse(&settingsifacev1.GetReceiptSettingsResponse{
		Header:      header,
		Footer:      footer,
		Width:       width,
		LogoEnabled: logoOn,
	}), nil
}

// SetReceiptSettings persists the receipt header + footer, the paper width
// and, when sent, "Cetak logo di struk" (owner-only).
func (s *SettingsService) SetReceiptSettings(
	ctx context.Context,
	req *connect.Request[settingsifacev1.SetReceiptSettingsRequest],
) (*connect.Response[settingsifacev1.SetReceiptSettingsResponse], error) {
	if err := common.SetReceiptText(ctx, s.db, req.Msg.Header, req.Msg.Footer); err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if err := common.SetReceiptWidth(ctx, s.db, req.Msg.Width); err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if req.Msg.LogoEnabled != nil {
		if err := common.SetReceiptLogoEnabled(ctx, s.db, *req.Msg.LogoEnabled); err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
	}
	width, err := common.GetReceiptWidth(ctx, s.db) // echo the coerced value
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	logoOn, err := common.GetReceiptLogoEnabled(ctx, s.db)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return connect.NewResponse(&settingsifacev1.SetReceiptSettingsResponse{
		Header:      req.Msg.Header,
		Footer:      req.Msg.Footer,
		Width:       width,
		LogoEnabled: logoOn,
	}), nil
}
