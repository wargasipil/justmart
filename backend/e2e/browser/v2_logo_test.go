package browser

import (
	"bytes"
	"context"
	"encoding/base64"
	"image"
	"image/color"
	"image/png"
	"io"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	posv1 "github.com/justmart/backend/gen/pos_iface/v1"
	settingsv1 "github.com/justmart/backend/gen/settings_iface/v1"
)

// The shop's receipt logo (card CF1): Pengaturan ▸ Pencetakan, frontend_v2.
// Helpers carry the prefix logo.

// logoPrinter is a raw-TCP "printer" on 127.0.0.1: every connection's bytes
// arrive on jobs, one job per print.
func logoPrinter(t *testing.T) (string, <-chan []byte) {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	jobs := make(chan []byte, 4)
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			b, _ := io.ReadAll(c)
			_ = c.Close()
			jobs <- b
		}
	}()
	t.Cleanup(func() { _ = ln.Close() })
	return ln.Addr().String(), jobs
}

// logoPNG is a 300 x 90 logo: a black frame and a grey block (dithers).
func logoPNG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 300, 90))
	for y := 0; y < 90; y++ {
		for x := 0; x < 300; x++ {
			c := color.RGBA{255, 255, 255, 255}
			if x < 8 || x >= 292 || y < 8 || y >= 82 {
				c = color.RGBA{0, 0, 0, 255}
			} else if x >= 60 && x < 240 && y >= 30 && y < 60 {
				c = color.RGBA{110, 110, 110, 255}
			}
			img.Set(x, y, c)
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// logoPick puts a PNG into the hidden logo file input, as a pick does.
func logoPick(p *san_e2e.Page, data []byte) {
	var ok bool
	p.Evaluate(`(() => {
		const input = document.querySelector("[data-testid=logo-file]");
		if (!input) return false;
		const bin = atob(`+strconv.Quote(base64.StdEncoding.EncodeToString(data))+`);
		const bytes = new Uint8Array(bin.length);
		for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
		const dt = new DataTransfer();
		dt.items.add(new File([bytes], "logo.png", { type: "image/png" }));
		input.files = dt.files;
		input.dispatchEvent(new Event("change", { bubbles: true }));
		return true;
	})()`, &ok)
	if !ok {
		p.T().Fatalf("no logo file input on the page")
	}
}

// logoShot saves a screenshot once dialogs, menus and toasts have settled.
func logoShot(p *san_e2e.Page, name string) {
	p.Evaluate(`new Promise(r => setTimeout(r, 900))`, nil)
	dir := filepath.Join("e2e-artifacts", "shots")
	_ = os.MkdirAll(dir, 0o755)
	p.Screenshot(filepath.Join(dir, name+".png"))
}

// logoNaturalWidth is the preview image's pixel width (the stored dots).
func logoNaturalWidth(p *san_e2e.Page) int {
	var w int
	p.Evaluate(`(() => { const i = document.querySelector("[data-testid=logo-preview] img"); return i ? i.naturalWidth : -1; })()`, &w)
	return w
}

// acceptance: SET-20
func TestV2Settings_ReceiptLogo(t *testing.T) {
	t.Parallel()
	addr, jobs := logoPrinter(t)
	s := NewShop(t, V2(), NetworkPrinter(addr))
	ctx := context.Background()
	m := marker()
	prod := s.Product(t, "LG-"+m, "Teh Botol "+m, "botol", 5_000)
	s.Stock(t, prod, "B-"+m, 20, 3_000)
	rpc(s.As.Settings.SetReceiptSettings(ctx, connect.NewRequest(&settingsv1.SetReceiptSettingsRequest{
		Header: "TOKO SEHAT\nJl. Melati 12", Footer: "Terima kasih", Width: 32,
	}))).Must(t, "SetReceiptSettings")

	p := s.OwnerPage(t)
	p.Goto("/settings?section=printing")
	san_e2e.Expect(p.Text("Logo struk").First()).ToBeVisible()
	san_e2e.Expect(p.Text("Belum ada logo")).ToBeVisible()
	san_e2e.Expect(p.Text("/PNG atau JPG, maks\\. 2 MB/").First()).ToBeVisible()
	p.Text("Belum ada logo").ScrollIntoView()
	logoShot(p, "logo-empty-1280")

	// Pick a file: the server's dry run comes back as the preview, at the
	// chosen paper (58 mm); nothing is stored until Simpan.
	logoPick(p, logoPNG(t))
	san_e2e.Expect(p.TestID("logo-preview")).ToBeVisible()
	san_e2e.Expect(p.TestID("logo-size")).ToContainText("titik di kertas 58 mm")
	san_e2e.Expect(p.Text("Cetak logo di struk").First()).ToBeVisible()
	bar := p.TestID("settings-unsaved-bar")
	san_e2e.Expect(bar).ToContainText("1 perubahan")
	none := rpc(s.As.Settings.GetReceiptLogo(ctx, connect.NewRequest(&settingsv1.GetReceiptLogoRequest{}))).Must(t, "GetReceiptLogo")
	if none.GetLogo() != nil {
		t.Fatal("the logo was stored before Simpan")
	}
	logoShot(p, "logo-preview-1280")

	p.TestID("settings-save").Click()
	san_e2e.Expect(p.Text("Pengaturan disimpan").First()).ToBeVisible()
	san_e2e.Expect(bar).ToBeHidden()

	// Stored: the preview on the page is the stored 1-bit image.
	got := rpc(s.As.Settings.GetReceiptLogo(ctx, connect.NewRequest(&settingsv1.GetReceiptLogoRequest{}))).Must(t, "GetReceiptLogo").GetLogo()
	if got == nil || got.GetPaper_58() == nil {
		t.Fatal("no logo stored after Simpan")
	}
	w58, h58 := int(got.GetPaper_58().GetWidth()), int(got.GetPaper_58().GetHeight())
	san_e2e.Expect(p.TestID("logo-size")).ToContainText(strconv.Itoa(w58) + " × " + strconv.Itoa(h58) + " titik")
	if nw := logoNaturalWidth(p); nw != w58 {
		t.Fatalf("preview image is %d px wide, the stored 58 mm logo %d dots", nw, w58)
	}
	logoShot(p, "logo-saved-1280")

	// A printed receipt carries the raster: GS v 0, 48 bytes a row (58 mm),
	// the stored height, before the header.
	sale := dashSell(t, s.As, dashLine{prod, 1})
	rpc(s.As.Sales.PrintReceipt(ctx, connect.NewRequest(&posv1.PrintReceiptRequest{SaleId: sale.GetId()}))).Must(t, "PrintReceipt")
	var job []byte
	select {
	case job = <-jobs:
	case <-time.After(10 * time.Second):
		t.Fatal("the printer got nothing")
	}
	head := []byte{0x1D, 'v', '0', 0, 48, 0, byte(h58), byte(h58 >> 8)}
	at := bytes.Index(job, head)
	if at < 0 {
		t.Fatalf("the printed receipt (%d bytes) has no GS v 0 raster of 48 x %d", len(job), h58)
	}
	if hdr := bytes.Index(job, []byte("TOKO SEHAT")); hdr < at {
		t.Fatalf("the logo (at %d) must print before the header (at %d)", at, hdr)
	}

	// The phone: the section full screen with the preview, no sideways scroll.
	pp := s.OwnerPage(t, Phone())
	pp.Goto("/settings?section=printing")
	san_e2e.Expect(pp.TestID("logo-preview")).ToBeVisible()
	pp.TestID("logo-preview").ScrollIntoView()
	NoSideScroll(t, pp)
	logoShot(pp, "logo-saved-390")

	// Hapus is in "...", asks first, and waits for Simpan.
	p.Role("button", "Lainnya untuk logo").Click()
	p.Role("menuitem", "Hapus logo").Click()
	ask := p.Role("alertdialog", "Hapus logo struk?")
	san_e2e.Expect(ask).ToBeVisible()
	logoShot(p, "logo-delete-ask-1280")
	ask.Role("button", "Hapus logo").Click()
	san_e2e.Expect(p.Text("Belum ada logo")).ToBeVisible()
	p.TestID("settings-save").Click()
	san_e2e.Expect(p.Text("Pengaturan disimpan").First()).ToBeVisible()
	gone := rpc(s.As.Settings.GetReceiptLogo(ctx, connect.NewRequest(&settingsv1.GetReceiptLogoRequest{}))).Must(t, "GetReceiptLogo")
	if gone.GetLogo() != nil {
		t.Fatal("the logo is still stored after Hapus + Simpan")
	}
}

// acceptance: SET-21
func TestV2Settings_ReceiptLogoNotForKasir(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	k := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir "+m)
	tok := s.Login(t, k.Email, k.Password)

	p := s.Page(t, tok, s.MainWarehouse, shAllowMissing())
	p.Goto("/settings?section=printing")
	san_e2e.Expect(p.Text("Anda tidak punya akses ke halaman ini").First()).ToBeVisible()
	san_e2e.Expect(p.TestID("logo-file")).ToHaveCount(0)
	san_e2e.Expect(p.Text("Logo struk")).ToHaveCount(0)

	// And the server refuses the Kasir's writes. Reading is open to the till
	// roles (the phone app prints header, footer and logo on its own Bluetooth
	// printer, card JMF14-S / SET-31).
	c := s.Clients(tok)
	if _, err := c.Settings.GetReceiptLogo(context.Background(), connect.NewRequest(&settingsv1.GetReceiptLogoRequest{})); err != nil {
		t.Fatalf("GetReceiptLogo as a Kasir: %v, want it readable", err)
	}
	if _, err := c.Settings.GetReceiptSettings(context.Background(), connect.NewRequest(&settingsv1.GetReceiptSettingsRequest{})); err != nil {
		t.Fatalf("GetReceiptSettings as a Kasir: %v, want it readable", err)
	}
	_, err := c.Settings.UploadReceiptLogo(context.Background(), connect.NewRequest(&settingsv1.UploadReceiptLogoRequest{Image: logoPNG(t)}))
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("UploadReceiptLogo as a Kasir: %v, want PermissionDenied", err)
	}
	_, err = c.Settings.DeleteReceiptLogo(context.Background(), connect.NewRequest(&settingsv1.DeleteReceiptLogoRequest{}))
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("DeleteReceiptLogo as a Kasir: %v, want PermissionDenied", err)
	}
}
