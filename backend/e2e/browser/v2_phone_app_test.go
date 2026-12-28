package browser

import (
	"context"
	"net"
	"os"
	"path/filepath"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	settingsv1 "github.com/justmart/backend/gen/settings_iface/v1"
	settingssvc "github.com/justmart/backend/internal/service/settings"
)

// Pengaturan ▸ Aplikasi HP (card JMF-QR): the QR the Justmart phone app scans
// to save the shop's server (docs/mobile-app.md). The test shop listens on
// 127.0.0.1, so it starts with the loopback warning; the test then stands in
// a server PC on the shop Wi-Fi (listen 0.0.0.0, two adapters) through the
// service's network probe. Nothing binds anything but 127.0.0.1.

// phShot saves a screenshot once the page has settled (QR, fonts, toasts).
func phShot(p *san_e2e.Page, name string) {
	p.Evaluate(`new Promise(r => setTimeout(r, 900))`, nil)
	dir := filepath.Join("e2e-artifacts", "shots")
	_ = os.MkdirAll(dir, 0o755)
	p.Screenshot(filepath.Join(dir, name+".png"))
}

// phLAN makes the shop's server look like a PC on the shop Wi-Fi.
func phLAN(s *Shop) {
	s.Settings.SetListen("0.0.0.0", 8080)
	s.Settings.SetNetworkProbe(func() ([]settingssvc.NetAdapter, net.IP) {
		return []settingssvc.NetAdapter{
			{Name: "Ethernet", Up: true, Addrs: []net.IP{net.ParseIP("10.0.0.7")}},
			{Name: "vEthernet (WSL)", Up: true, Addrs: []net.IP{net.ParseIP("172.20.48.1")}},
			{Name: "Wi-Fi", Up: true, Addrs: []net.IP{net.ParseIP("192.168.1.10")}},
		}, net.ParseIP("192.168.1.10")
	})
}

func phConnect(t *testing.T, s *Shop) *settingsv1.GetPhoneAppConnectResponse {
	t.Helper()
	return rpc(s.As.Settings.GetPhoneAppConnect(context.Background(),
		connect.NewRequest(&settingsv1.GetPhoneAppConnectRequest{}))).Must(t, "GetPhoneAppConnect")
}

// acceptance: SET-29
func TestV2Settings_PhoneAppQR(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("pharmacy"))
	rpc(s.As.Settings.UpdateSettings(context.Background(), connect.NewRequest(&settingsv1.UpdateSettingsRequest{
		AppTitle: "Apotek Sehat", LowStockThreshold: 10, RefundWindowDays: 7,
	}))).Must(t, "UpdateSettings")

	p := s.OwnerPage(t)
	p.Goto("/settings?section=phone")
	san_e2e.Expect(p.TestID("settings-menu-phone")).ToBeVisible()
	san_e2e.Expect(p.TestID("phone-shop")).ToHaveText("Apotek Sehat")

	// 127.0.0.1 only: the warning, no LAN address, no QR yet.
	san_e2e.Expect(p.TestID("phone-loopback")).ToContainText("Server hanya mendengarkan 127.0.0.1")
	san_e2e.Expect(p.TestID("phone-noqr")).ToBeVisible()
	san_e2e.Expect(p.TestID("phone-lan")).ToHaveText("Tidak ada")
	phShot(p, "phone-app-loopback-1280")

	// http:// is refused on the field and nothing is stored.
	field := p.CSS("#phone-remote")
	field.Fill("http://apotek-sehat.example.com")
	p.TestID("phone-remote-save").Click()
	san_e2e.Expect(p.TestID("phone-remote-error")).ToHaveText("Alamat jarak jauh harus diawali https://")
	if got := phConnect(t, s).GetRemoteUrl(); got != "" {
		t.Fatalf("remote_url after a refused save = %q, want empty", got)
	}

	// A bare host is saved as https://; the QR now carries the remote address.
	field.Fill("Apotek-Sehat.example.com")
	p.TestID("phone-remote-save").Click()
	san_e2e.Expect(p.Text("Alamat jarak jauh disimpan").First()).ToBeVisible()
	san_e2e.Expect(field).ToHaveValue("https://apotek-sehat.example.com")
	qr := p.TestID("phone-qr")
	san_e2e.Expect(qr).ToBeVisible()
	want := phConnect(t, s).GetPayload()
	if want != "justmart://connect?v=1&name=Apotek%20Sehat&remote=https%3A%2F%2Fapotek-sehat.example.com" {
		t.Fatalf("server payload = %q", want)
	}
	if got := qr.Attr("data-payload"); got != want {
		t.Fatalf("QR payload on screen = %q, want the server's %q", got, want)
	}

	// On the shop Wi-Fi: no warning, the preferred address first, and the QR
	// follows the chosen address.
	phLAN(s)
	p.Goto("/settings?section=phone")
	san_e2e.Expect(p.TestID("phone-lan")).ToHaveText("http://192.168.1.10:8080")
	san_e2e.Expect(p.TestID("phone-loopback")).ToHaveCount(0)
	info := phConnect(t, s)
	if len(info.GetLanAddresses()) != 2 {
		t.Fatalf("LAN addresses = %v, want Wi-Fi + Ethernet (WSL skipped)", info.GetLanAddresses())
	}
	if got := p.TestID("phone-qr").Attr("data-payload"); got != info.GetLanAddresses()[0].GetPayload() {
		t.Fatalf("QR payload = %q, want the preferred address's %q", got, info.GetLanAddresses()[0].GetPayload())
	}
	phShot(p, "phone-app-1280-id-light")

	chooseValue(p.TestID("phone-lan-pick"), "10.0.0.7")
	san_e2e.Expect(p.TestID("phone-lan")).ToHaveText("http://10.0.0.7:8080")
	other := "justmart://connect?v=1&name=Apotek%20Sehat&lan=http%3A%2F%2F10.0.0.7%3A8080&remote=https%3A%2F%2Fapotek-sehat.example.com"
	deadline := time.Now().Add(5 * time.Second)
	for p.TestID("phone-qr").Attr("data-payload") != other && time.Now().Before(deadline) {
		time.Sleep(100 * time.Millisecond)
	}
	if got := p.TestID("phone-qr").Attr("data-payload"); got != other {
		t.Fatalf("QR payload after choosing 10.0.0.7 = %q, want %q", got, other)
	}

	// Clearing the field and saving removes the remote address.
	field = p.CSS("#phone-remote")
	field.Fill("")
	p.TestID("phone-remote-save").Click()
	san_e2e.Expect(p.Text("Alamat jarak jauh dihapus").First()).ToBeVisible()
	if got := phConnect(t, s).GetRemoteUrl(); got != "" {
		t.Fatalf("remote_url after clearing = %q, want empty", got)
	}
	// Put it back for the screenshots.
	field.Fill("https://apotek-sehat.example.com")
	p.TestID("phone-remote-save").Click()
	san_e2e.Expect(p.TestID("phone-remote-save")).ToHaveCount(0)

	// The other looks: dark, English, phone width.
	dark := s.OwnerPage(t, Storage(map[string]string{"justmart_color_mode": "dark"}))
	dark.Goto("/settings?section=phone")
	san_e2e.Expect(dark.TestID("phone-qr")).ToBeVisible()
	phShot(dark, "phone-app-1280-id-dark")

	en := s.OwnerPage(t, Storage(map[string]string{"justmart_lang": "en"}))
	en.Goto("/settings?section=phone")
	san_e2e.Expect(en.Text("Local address (shop Wi-Fi)").First()).ToBeVisible()
	phShot(en, "phone-app-1280-en-light")

	for _, look := range []struct {
		name string
		kv   map[string]string
	}{
		{"phone-app-390-id-light", nil},
		{"phone-app-390-id-dark", map[string]string{"justmart_color_mode": "dark"}},
		{"phone-app-390-en-light", map[string]string{"justmart_lang": "en"}},
		{"phone-app-390-en-dark", map[string]string{"justmart_lang": "en", "justmart_color_mode": "dark"}},
	} {
		opts := []PageOption{Phone()}
		if look.kv != nil {
			opts = append(opts, Storage(look.kv))
		}
		ph := s.OwnerPage(t, opts...)
		ph.Goto("/settings?section=phone")
		san_e2e.Expect(ph.TestID("phone-qr")).ToBeVisible()
		NoSideScroll(t, ph)
		phShot(ph, look.name)
	}
	ed := s.OwnerPage(t, Storage(map[string]string{"justmart_lang": "en", "justmart_color_mode": "dark"}))
	ed.Goto("/settings?section=phone")
	san_e2e.Expect(ed.TestID("phone-qr")).ToBeVisible()
	phShot(ed, "phone-app-1280-en-dark")
}

// acceptance: SET-30
func TestV2Settings_PhoneAppNotForKasirOrAdmin(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	for _, u := range []struct {
		role authv1.Role
		name string
	}{
		{authv1.Role_ROLE_CASHIER, "Kasir " + m},
		{authv1.Role_ROLE_PHARMACIST, "Admin " + m},
	} {
		usr := s.User(t, u.role, u.name)
		tok := s.Login(t, usr.Email, usr.Password)
		p := s.Page(t, tok, s.MainWarehouse, shAllowMissing())
		p.Goto("/settings?section=phone")
		san_e2e.Expect(p.Text("Anda tidak punya akses ke halaman ini").First()).ToBeVisible()
		san_e2e.Expect(p.TestID("phone-qr")).ToHaveCount(0)
		san_e2e.Expect(p.TestID("phone-shop")).ToHaveCount(0)
		san_e2e.Expect(p.Text("Aplikasi HP")).ToHaveCount(0)

		c := s.Clients(tok)
		_, err := c.Settings.GetPhoneAppConnect(context.Background(), connect.NewRequest(&settingsv1.GetPhoneAppConnectRequest{}))
		if connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("GetPhoneAppConnect as %s: %v, want PermissionDenied", u.name, err)
		}
		_, err = c.Settings.SetPhoneAppRemoteUrl(context.Background(), connect.NewRequest(&settingsv1.SetPhoneAppRemoteUrlRequest{RemoteUrl: "https://x.example.com"}))
		if connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("SetPhoneAppRemoteUrl as %s: %v, want PermissionDenied", u.name, err)
		}
	}
}
