package browser

import (
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"

	"github.com/wargasipil/san_e2e"
)

// Pengaturan ▸ Aplikasi HP, second card (card JMF17): the newest Justmart
// phone app, where it comes from, its download link and a QR of the link, so
// the owner hands the app to staff. The shop asks a fake GitHub (repo
// wargasipil/justmart_flutter, tag app-vX.Y.Z) and its own phone-app folder.

// fakePhoneRelease plays api.github.com for the phone app's repo: status 200
// answers tag app-v<version>; any other status is GitHub refusing / broken.
func fakePhoneRelease(t *testing.T, status int, version string) (*httptest.Server, *atomic.Int32) {
	t.Helper()
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/repos/wargasipil/justmart_flutter/releases/latest" {
			http.NotFound(w, r)
			return
		}
		calls.Add(1)
		if status != http.StatusOK {
			http.Error(w, "GitHub is having a bad day", status)
			return
		}
		tag := "app-v" + version
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"tag_name":"`+tag+`","body":"## Yang baru\n- Versi baru tersedia\n\nversionCode: 2","html_url":"https://github.com/wargasipil/justmart_flutter/releases/tag/`+tag+
			`","published_at":"2027-01-02T03:04:05Z","assets":[{"name":"justmart-`+version+`-arm64.apk","browser_download_url":"https://github.com/wargasipil/justmart_flutter/releases/download/`+tag+`/justmart-`+version+`-arm64.apk","size":36500000}]}`)
	}))
	t.Cleanup(srv.Close)
	return srv, &calls
}

// acceptance: SET-38
func TestV2Settings_PhoneAppDownload(t *testing.T) {
	t.Parallel()
	gh, calls := fakePhoneRelease(t, http.StatusOK, "1.2.0")
	s := NewShop(t, V2(), Business("pharmacy"), UpdateServer(gh.URL))

	p := s.OwnerPage(t)
	p.Goto("/settings?section=phone")
	// From GitHub: the version, the release date, the source, the arm64 link
	// and a QR of exactly that link; the hint to put an APK on the server.
	ghLink := "https://github.com/wargasipil/justmart_flutter/releases/download/app-v1.2.0/justmart-1.2.0-arm64.apk"
	san_e2e.Expect(p.TestID("phone-app-version")).ToHaveText("v1.2.0")
	san_e2e.Expect(p.TestID("phone-app-card")).ToContainText("dirilis 2 Jan 2027")
	san_e2e.Expect(p.TestID("phone-app-source")).ToHaveText("GitHub: HP perlu internet")
	san_e2e.Expect(p.TestID("phone-app-link")).ToHaveText(ghLink)
	if got := p.TestID("phone-app-qr").Attr("data-link"); got != ghLink {
		t.Fatalf("QR link = %q, want %q", got, ghLink)
	}
	san_e2e.Expect(p.TestID("phone-app-copy-hint")).ToContainText("justmart-1.2.0-arm64.apk")
	phShot(p, "phone-app-download-github-1280")

	// The APK copied into the shop's app folder: Periksa lagi now hands out
	// this server's own copy (no internet needed on the phone).
	if err := os.MkdirAll(s.PhoneAppDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(s.PhoneAppDir, "justmart-1.2.0-arm64.apk"), []byte("fake apk 1.2.0"), 0o644); err != nil {
		t.Fatal(err)
	}
	before := calls.Load()
	p.TestID("phone-app-check").Click()
	san_e2e.Expect(p.TestID("phone-app-source")).ToHaveText("Server toko ini: HP di Wi-Fi toko tidak perlu internet")
	if calls.Load() <= before {
		t.Fatalf("Periksa lagi did not ask GitHub again (calls %d)", calls.Load())
	}
	link := s.URL + "/app/justmart.apk"
	san_e2e.Expect(p.TestID("phone-app-link")).ToHaveText(link)
	if got := p.TestID("phone-app-qr").Attr("data-link"); got != link {
		t.Fatalf("QR link = %q, want %q", got, link)
	}
	san_e2e.Expect(p.TestID("phone-app-copy-hint")).ToHaveCount(0)
	res, err := http.Get(link)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(res.Body)
	_ = res.Body.Close()
	if res.StatusCode != http.StatusOK || string(body) != "fake apk 1.2.0" ||
		res.Header.Get("Content-Type") != "application/vnd.android.package-archive" {
		t.Fatalf("GET %s = %d %q (%s)", link, res.StatusCode, body, res.Header.Get("Content-Type"))
	}
	phShot(p, "phone-app-download-1280-id-light")

	dark := s.OwnerPage(t, Storage(map[string]string{"justmart_color_mode": "dark"}))
	dark.Goto("/settings?section=phone")
	san_e2e.Expect(dark.TestID("phone-app-qr")).ToBeVisible()
	phShot(dark, "phone-app-download-1280-id-dark")

	en := s.OwnerPage(t, Storage(map[string]string{"justmart_lang": "en"}))
	en.Goto("/settings?section=phone")
	san_e2e.Expect(en.TestID("phone-app-source")).ToHaveText("This shop server: phones on the shop Wi-Fi need no internet")
	phShot(en, "phone-app-download-1280-en-light")

	for _, look := range []struct {
		name string
		kv   map[string]string
	}{
		{"phone-app-download-390-id-light", nil},
		{"phone-app-download-390-id-dark", map[string]string{"justmart_color_mode": "dark"}},
		{"phone-app-download-390-en-light", map[string]string{"justmart_lang": "en"}},
		{"phone-app-download-390-en-dark", map[string]string{"justmart_lang": "en", "justmart_color_mode": "dark"}},
	} {
		opts := []PageOption{Phone()}
		if look.kv != nil {
			opts = append(opts, Storage(look.kv))
		}
		ph := s.OwnerPage(t, opts...)
		ph.Goto("/settings?section=phone")
		san_e2e.Expect(ph.TestID("phone-app-qr")).ToBeVisible()
		ph.TestID("phone-app-card").ScrollIntoView()
		NoSideScroll(t, ph)
		phShot(ph, look.name)
	}
}

// GitHub down and no copy on the server: the card says why and shows no QR.
// acceptance: SET-38
func TestV2Settings_PhoneAppDownloadGitHubDown(t *testing.T) {
	t.Parallel()
	gh, _ := fakePhoneRelease(t, http.StatusServiceUnavailable, "")
	s := NewShop(t, V2(), Business("pharmacy"), UpdateServer(gh.URL))

	p := s.OwnerPage(t)
	p.Goto("/settings?section=phone")
	san_e2e.Expect(p.TestID("phone-app-failed")).ToHaveText("Server pembaruan sedang bermasalah. Coba lagi nanti.")
	san_e2e.Expect(p.TestID("phone-app-noqr")).ToHaveText("Belum ada versi aplikasi yang bisa diunduh.")
	san_e2e.Expect(p.TestID("phone-app-version")).ToHaveText("–")
	san_e2e.Expect(p.TestID("phone-app-link")).ToHaveCount(0)
	phShot(p, "phone-app-download-github-down-1280")
}
