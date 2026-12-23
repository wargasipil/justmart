package sale_test

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/png"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	settingsifacev1 "github.com/justmart/backend/gen/settings_iface/v1"
	"github.com/justmart/backend/internal/config"
	"github.com/justmart/backend/internal/printer"
	"github.com/justmart/backend/internal/service/common"
	salesvc "github.com/justmart/backend/internal/service/sale"
	"github.com/justmart/backend/internal/service/servicetest"
	settingssvc "github.com/justmart/backend/internal/service/settings"
)

// A receipt prints the shop's logo as a GS v 0 raster, centred, above the
// header, at the paper width set in Pengaturan; with the switch off or no
// logo it prints none.
// acceptance: SET-18
func TestPrintReceipt_Logo(t *testing.T) {
	t.Parallel()
	gormDB, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	svc := salesvc.NewSaleService(gormDB, cfg.Printer)
	fake := &fakePusher{}
	svc.SetConnector(config.Connector{Mode: "connector"}, fake)
	settings := settingssvc.NewSettingsService(gormDB)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)

	productID := seedProduct(t, gormDB, "logo-sku-1", "Paracetamol", 2000)
	seedStock(t, gormDB, productID, ownerID, 10)
	saleID := startDraft(t, svc, ctx)
	completeOne(t, svc, ctx, productID, saleID, 1, 5000)
	print := func() []byte {
		t.Helper()
		fake.payload = nil
		_, err := svc.PrintReceipt(ctx, connect.NewRequest(&posifacev1.PrintReceiptRequest{SaleId: saleID}))
		require.NoError(t, err)
		return fake.payload
	}
	setReceipt := func(width int32, logo *bool) {
		t.Helper()
		_, err := settings.SetReceiptSettings(ctx, connect.NewRequest(&settingsifacev1.SetReceiptSettingsRequest{
			Header: "APOTEK SEHAT", Footer: "Terima kasih", Width: width, LogoEnabled: logo,
		}))
		require.NoError(t, err)
	}
	setReceipt(32, nil)

	// No logo yet: no raster.
	require.NotContains(t, string(print()), "\x1dv0")

	img := image.NewRGBA(image.Rect(0, 0, 200, 60))
	for y := 0; y < 60; y++ {
		for x := 0; x < 200; x++ {
			img.Set(x, y, color.Black)
		}
	}
	var buf bytes.Buffer
	require.NoError(t, png.Encode(&buf, img))
	_, err := settings.UploadReceiptLogo(ctx, connect.NewRequest(&settingsifacev1.UploadReceiptLogoRequest{Image: buf.Bytes()}))
	require.NoError(t, err)

	// 58 mm: 48 bytes per row, 60 rows, the stored bitmap centred, before the header.
	out := print()
	head := []byte{0x1D, 'v', '0', 0, 48, 0, 60, 0}
	at := bytes.Index(out, head)
	require.Positive(t, at, "the receipt carries the logo raster")
	require.Less(t, at, bytes.Index(out, []byte("APOTEK SEHAT")))
	stored := common.ReceiptLogoFor(ctx, gormDB, 32)
	require.NotNil(t, stored)
	want := stored.CenteredIn(printer.Paper58Dots).Bits
	require.Equal(t, want, out[at+len(head):at+len(head)+len(want)])

	// 80 mm: the 80 mm rendition, 72 bytes per row.
	setReceipt(48, nil)
	require.Contains(t, string(print()), string([]byte{0x1D, 'v', '0', 0, 72, 0, 60, 0}))

	// Switched off: the logo stays stored but does not print.
	off := false
	setReceipt(48, &off)
	require.NotContains(t, string(print()), "\x1dv0")
	on := true
	setReceipt(48, &on)
	require.Contains(t, string(print()), "\x1dv0")

	// Deleted: none.
	_, err = settings.DeleteReceiptLogo(ctx, connect.NewRequest(&settingsifacev1.DeleteReceiptLogoRequest{}))
	require.NoError(t, err)
	require.NotContains(t, string(print()), "\x1dv0")
}
