package settings_test

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	settingsifacev1 "github.com/justmart/backend/gen/settings_iface/v1"
	"github.com/justmart/backend/gen/settings_iface/v1/settingsifacev1connect"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/printer"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/servicetest"
	settingssvc "github.com/justmart/backend/internal/service/settings"
)

// logoImage is a 600x150 black bar on white with a grey patch: wide enough
// to be scaled for both papers.
func logoImage() image.Image {
	img := image.NewRGBA(image.Rect(0, 0, 600, 150))
	for y := 0; y < 150; y++ {
		for x := 0; x < 600; x++ {
			c := color.RGBA{255, 255, 255, 255}
			switch {
			case y >= 20 && y < 60:
				c = color.RGBA{0, 0, 0, 255}
			case y >= 80 && y < 130 && x >= 100 && x < 500:
				c = color.RGBA{120, 120, 120, 255}
			}
			img.Set(x, y, c)
		}
	}
	return img
}

func encodePNG(t *testing.T, img image.Image) []byte {
	t.Helper()
	var buf bytes.Buffer
	require.NoError(t, png.Encode(&buf, img))
	return buf.Bytes()
}

func requireToken(t *testing.T, err error, code connect.Code, token string) {
	t.Helper()
	require.Error(t, err)
	require.Equal(t, code, connect.CodeOf(err))
	var ce *connect.Error
	require.True(t, errors.As(err, &ce))
	require.Equal(t, token, ce.Message())
}

// The owner uploads a PNG or JPEG; the server stores a 1-bit logo for 58 and
// 80 mm and Get returns exactly those images; a dry run stores nothing; a
// too-large file, a non-image and a blank image are refused with tokens;
// delete removes it; "Cetak logo di struk" round-trips (on when never set,
// unchanged when not sent); only the owner may write, Admin may read.
// acceptance: SET-17
func TestReceiptLogo_UploadGetDelete(t *testing.T) {
	t.Parallel()
	db := servicetest.NewDB(t, servicetest.NewConfig(t))
	svc := settingssvc.NewSettingsService(db)
	ctx := context.Background()

	got, err := svc.GetReceiptLogo(ctx, connect.NewRequest(&settingsifacev1.GetReceiptLogoRequest{}))
	require.NoError(t, err)
	require.Nil(t, got.Msg.Logo, "a new shop has no logo")
	require.EqualValues(t, printer.MaxLogoUploadBytes, got.Msg.MaxUploadBytes)

	// Dry run: previews, nothing stored.
	dry, err := svc.UploadReceiptLogo(ctx, connect.NewRequest(&settingsifacev1.UploadReceiptLogoRequest{Image: encodePNG(t, logoImage()), DryRun: true}))
	require.NoError(t, err)
	require.EqualValues(t, 384, dry.Msg.Logo.GetPaper_58().GetWidth())
	require.EqualValues(t, 70, dry.Msg.Logo.GetPaper_58().GetHeight()) // white rows trimmed: 600x110 -> 384x70
	got, err = svc.GetReceiptLogo(ctx, connect.NewRequest(&settingsifacev1.GetReceiptLogoRequest{}))
	require.NoError(t, err)
	require.Nil(t, got.Msg.Logo, "a dry run stores nothing")

	// Upload for real.
	up, err := svc.UploadReceiptLogo(ctx, connect.NewRequest(&settingsifacev1.UploadReceiptLogoRequest{Image: encodePNG(t, logoImage())}))
	require.NoError(t, err)
	require.Positive(t, up.Msg.Logo.GetUpdatedAt())
	got, err = svc.GetReceiptLogo(ctx, connect.NewRequest(&settingsifacev1.GetReceiptLogoRequest{}))
	require.NoError(t, err)
	require.NotNil(t, got.Msg.Logo)
	require.EqualValues(t, 58, got.Msg.Logo.GetPaper_58().GetPaperMm())
	require.EqualValues(t, 576, got.Msg.Logo.GetPaper_80().GetWidth())
	require.Equal(t, up.Msg.Logo.GetPaper_58().GetPng(), got.Msg.Logo.GetPaper_58().GetPng(), "the preview is the stored image")
	require.Equal(t, up.Msg.Logo.GetPaper_80().GetPng(), got.Msg.Logo.GetPaper_80().GetPng())

	// The preview PNG decodes to the stored size, black and white only.
	prev, err := png.Decode(bytes.NewReader(got.Msg.Logo.GetPaper_58().GetPng()))
	require.NoError(t, err)
	require.Equal(t, int(got.Msg.Logo.GetPaper_58().GetWidth()), prev.Bounds().Dx())
	for y := 0; y < prev.Bounds().Dy(); y++ {
		for x := 0; x < prev.Bounds().Dx(); x++ {
			r, g, b, _ := prev.At(x, y).RGBA()
			require.True(t, (r == 0 && g == 0 && b == 0) || (r == 0xffff && g == 0xffff && b == 0xffff))
		}
	}

	// What a receipt prints is that same stored bitmap.
	logos, _, err := common.LoadReceiptLogos(ctx, db)
	require.NoError(t, err)
	require.Len(t, logos, 2)
	require.Equal(t, logos[printer.Paper58Dots], *common.ReceiptLogoFor(ctx, db, 32))
	require.Equal(t, logos[printer.Paper80Dots], *common.ReceiptLogoFor(ctx, db, 48))

	// A JPEG replaces it.
	var jbuf bytes.Buffer
	require.NoError(t, jpeg.Encode(&jbuf, logoImage(), &jpeg.Options{Quality: 90}))
	_, err = svc.UploadReceiptLogo(ctx, connect.NewRequest(&settingsifacev1.UploadReceiptLogoRequest{Image: jbuf.Bytes()}))
	require.NoError(t, err)

	// Refusals keep the stored logo.
	_, err = svc.UploadReceiptLogo(ctx, connect.NewRequest(&settingsifacev1.UploadReceiptLogoRequest{Image: make([]byte, printer.MaxLogoUploadBytes+1)}))
	requireToken(t, err, connect.CodeInvalidArgument, "receipt_logo.too_large")
	_, err = svc.UploadReceiptLogo(ctx, connect.NewRequest(&settingsifacev1.UploadReceiptLogoRequest{Image: []byte("%PDF-1.4 not an image")}))
	requireToken(t, err, connect.CodeInvalidArgument, "receipt_logo.not_an_image")
	white := image.NewRGBA(image.Rect(0, 0, 40, 40))
	for i := range white.Pix {
		white.Pix[i] = 255
	}
	_, err = svc.UploadReceiptLogo(ctx, connect.NewRequest(&settingsifacev1.UploadReceiptLogoRequest{Image: encodePNG(t, white)}))
	requireToken(t, err, connect.CodeInvalidArgument, "receipt_logo.blank")
	got, err = svc.GetReceiptLogo(ctx, connect.NewRequest(&settingsifacev1.GetReceiptLogoRequest{}))
	require.NoError(t, err)
	require.NotNil(t, got.Msg.Logo, "a refused upload keeps the stored logo")

	// "Cetak logo di struk": on when never set; off stops the print; a
	// SetReceiptSettings without the field (the old screens) leaves it.
	rs, err := svc.GetReceiptSettings(ctx, connect.NewRequest(&settingsifacev1.GetReceiptSettingsRequest{}))
	require.NoError(t, err)
	require.True(t, rs.Msg.LogoEnabled)
	off := false
	set, err := svc.SetReceiptSettings(ctx, connect.NewRequest(&settingsifacev1.SetReceiptSettingsRequest{Header: "H", Width: 32, LogoEnabled: &off}))
	require.NoError(t, err)
	require.False(t, set.Msg.LogoEnabled)
	require.Nil(t, common.ReceiptLogoFor(ctx, db, 32), "switched off: the receipt prints no logo")
	set, err = svc.SetReceiptSettings(ctx, connect.NewRequest(&settingsifacev1.SetReceiptSettingsRequest{Header: "H2", Width: 32}))
	require.NoError(t, err)
	require.False(t, set.Msg.LogoEnabled, "not sent = unchanged")
	on := true
	_, err = svc.SetReceiptSettings(ctx, connect.NewRequest(&settingsifacev1.SetReceiptSettingsRequest{Header: "H2", Width: 32, LogoEnabled: &on}))
	require.NoError(t, err)
	require.NotNil(t, common.ReceiptLogoFor(ctx, db, 32))

	// Delete.
	_, err = svc.DeleteReceiptLogo(ctx, connect.NewRequest(&settingsifacev1.DeleteReceiptLogoRequest{}))
	require.NoError(t, err)
	got, err = svc.GetReceiptLogo(ctx, connect.NewRequest(&settingsifacev1.GetReceiptLogoRequest{}))
	require.NoError(t, err)
	require.Nil(t, got.Msg.Logo)
	require.Nil(t, common.ReceiptLogoFor(ctx, db, 32), "no logo, nothing printed")
	_, err = svc.DeleteReceiptLogo(ctx, connect.NewRequest(&settingsifacev1.DeleteReceiptLogoRequest{}))
	require.NoError(t, err, "deleting nothing is fine")

	// Roles (declared in the proto, enforced by the auth interceptor).
	policy := auth.BuildPolicy()
	roles := func(proc string) []string {
		p, ok := policy[proc]
		require.True(t, ok, proc)
		require.False(t, p.Public, proc)
		var out []string
		for r := range p.AllowedRoles {
			out = append(out, r)
		}
		return out
	}
	require.ElementsMatch(t, []string{"OWNER"}, roles(settingsifacev1connect.SettingsServiceUploadReceiptLogoProcedure))
	require.ElementsMatch(t, []string{"OWNER"}, roles(settingsifacev1connect.SettingsServiceDeleteReceiptLogoProcedure))
	// Reading it is open to the till roles too: the phone app prints the logo on
	// its own Bluetooth printer (card JMF14-S, SET-31).
	require.ElementsMatch(t, []string{"OWNER", "PHARMACIST", "CASHIER", "APOTEKER", "WAITER"},
		roles(settingsifacev1connect.SettingsServiceGetReceiptLogoProcedure))
}
