package settings

import (
	"context"
	"errors"

	"connectrpc.com/connect"

	settingsifacev1 "github.com/justmart/backend/gen/settings_iface/v1"
	"github.com/justmart/backend/internal/printer"
	"github.com/justmart/backend/internal/service/common"
)

// GetReceiptLogo returns the shop's receipt logo as the stored 1-bit images
// (one per paper width) for the Pengaturan ▸ Pencetakan preview, plus the
// upload limit. No logo = an unset logo field.
func (s *SettingsService) GetReceiptLogo(
	ctx context.Context,
	_ *connect.Request[settingsifacev1.GetReceiptLogoRequest],
) (*connect.Response[settingsifacev1.GetReceiptLogoResponse], error) {
	logos, at, err := common.LoadReceiptLogos(ctx, s.db)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	res := &settingsifacev1.GetReceiptLogoResponse{MaxUploadBytes: printer.MaxLogoUploadBytes}
	if len(logos) > 0 {
		res.Logo = receiptLogoProto(logos, at.Unix())
	}
	return connect.NewResponse(res), nil
}

// UploadReceiptLogo converts a PNG / JPEG into the 1-bit logo for 58 and
// 80 mm paper and stores both (owner-only). dry_run converts and returns the
// previews without storing, so Pengaturan can show what will print before
// Simpan.
func (s *SettingsService) UploadReceiptLogo(
	ctx context.Context,
	req *connect.Request[settingsifacev1.UploadReceiptLogoRequest],
) (*connect.Response[settingsifacev1.UploadReceiptLogoResponse], error) {
	img, err := printer.DecodeLogo(req.Msg.Image)
	if err != nil {
		return nil, logoError(err)
	}
	logos := make(map[int]printer.Bitmap, len(common.LogoPaperDots))
	for _, dots := range common.LogoPaperDots {
		bm, err := printer.ConvertLogo(img, dots)
		if err != nil {
			return nil, logoError(err)
		}
		logos[dots] = bm
	}
	var at int64
	if !req.Msg.DryRun {
		if err := common.SaveReceiptLogos(ctx, s.db, logos); err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		_, stored, err := common.LoadReceiptLogos(ctx, s.db)
		if err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		at = stored.Unix()
	}
	return connect.NewResponse(&settingsifacev1.UploadReceiptLogoResponse{Logo: receiptLogoProto(logos, at)}), nil
}

// DeleteReceiptLogo removes the shop's receipt logo (owner-only). Deleting
// when there is none is not an error.
func (s *SettingsService) DeleteReceiptLogo(
	ctx context.Context,
	_ *connect.Request[settingsifacev1.DeleteReceiptLogoRequest],
) (*connect.Response[settingsifacev1.DeleteReceiptLogoResponse], error) {
	if err := common.DeleteReceiptLogos(ctx, s.db); err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return connect.NewResponse(&settingsifacev1.DeleteReceiptLogoResponse{}), nil
}

// logoError turns a conversion failure into its token.
func logoError(err error) error {
	switch {
	case errors.Is(err, printer.ErrLogoTooLarge):
		return settingsErr(connect.CodeInvalidArgument, "receipt_logo.too_large", &settingsifacev1.SettingsServiceErr{
			Error: &settingsifacev1.SettingsServiceErr_LogoTooLarge{LogoTooLarge: &settingsifacev1.LogoTooLargeErr{
				MaxMb: int32(printer.MaxLogoUploadBytes >> 20), MaxMegapixels: int32(printer.MaxLogoPixels / 1_000_000),
			}},
		})
	case errors.Is(err, printer.ErrLogoBlank):
		return settingsErr(connect.CodeInvalidArgument, "receipt_logo.blank", &settingsifacev1.SettingsServiceErr{
			Error: &settingsifacev1.SettingsServiceErr_LogoBlank{LogoBlank: &settingsifacev1.LogoBlankErr{}},
		})
	default:
		return settingsErr(connect.CodeInvalidArgument, "receipt_logo.not_an_image", &settingsifacev1.SettingsServiceErr{
			Error: &settingsifacev1.SettingsServiceErr_LogoNotImage{LogoNotImage: &settingsifacev1.LogoNotImageErr{}},
		})
	}
}

func receiptLogoProto(logos map[int]printer.Bitmap, updatedAt int64) *settingsifacev1.ReceiptLogo {
	img := func(dots, mm int32) *settingsifacev1.ReceiptLogoImage {
		bm, ok := logos[int(dots)]
		if !ok || !bm.Valid() {
			return nil
		}
		return &settingsifacev1.ReceiptLogoImage{PaperMm: mm, Width: int32(bm.Width), Height: int32(bm.Height), Png: bm.PNG()}
	}
	return &settingsifacev1.ReceiptLogo{
		Paper_58:  img(printer.Paper58Dots, 58),
		Paper_80:  img(printer.Paper80Dots, 80),
		UpdatedAt: updatedAt,
	}
}
