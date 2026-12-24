package browser

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/wargasipil/san_e2e"
)

// Card IC1: Justmart has ONE app icon (a receipt with a green check on the
// indigo getresolved tile) in every shop type: the browser tab, the phone home
// screen (apple-touch + manifest) and the logo beside the app name in the top
// bar / sidebar and on the sign-in page. Helpers carry the prefix brand.

type brandHead struct {
	Icons    []string `json:"icons"`
	Apple    string   `json:"apple"`
	Manifest string   `json:"manifest"`
	Logo     string   `json:"logo"`
	Loaded   bool     `json:"loaded"`
	Width    float64  `json:"width"`
}

// brandRead reads the page's icon links and its first app-icon logo.
func brandRead(t *testing.T, p *san_e2e.Page) brandHead {
	t.Helper()
	var raw string
	p.Evaluate(`(() => {
		const attr = (sel) => [...document.querySelectorAll(sel)].map((l) => l.getAttribute("href"));
		const img = document.querySelector('[data-testid="app-icon"]');
		return JSON.stringify({
			icons: attr('link[rel="icon"]'),
			apple: attr('link[rel="apple-touch-icon"]')[0] || "",
			manifest: attr('link[rel="manifest"]')[0] || "",
			logo: img ? img.getAttribute("src") : "",
			loaded: !!img && img.complete && img.naturalWidth > 0,
			width: img ? img.getBoundingClientRect().width : 0,
		});
	})()`, &raw)
	var h brandHead
	if err := json.Unmarshal([]byte(raw), &h); err != nil {
		t.Fatalf("%v: %s", err, raw)
	}
	return h
}

func brandCheckHead(t *testing.T, h brandHead, logo string) {
	t.Helper()
	if strings.Join(h.Icons, " ") != "/favicon.svg /favicon-32.png /favicon-16.png" {
		t.Fatalf("tab icons %v, want the Justmart icon (svg + 32 + 16 png)", h.Icons)
	}
	if h.Apple != "/apple-touch-icon.png" || h.Manifest != "/manifest.webmanifest" {
		t.Fatalf("phone icons: apple %q, manifest %q", h.Apple, h.Manifest)
	}
	if h.Logo != logo || !h.Loaded {
		t.Fatalf("app logo %q (loaded %v), want %s shown", h.Logo, h.Loaded, logo)
	}
}

// acceptance: BRAND-3
func TestV2Brand_OneIconInEveryPack(t *testing.T) {
	t.Parallel()
	for _, business := range []string{"retail", "pharmacy", "restaurant"} {
		t.Run(business, func(t *testing.T) {
			t.Parallel()
			s := NewShop(t, V2(), Business(business))

			// The shell: the tab icon and the logo beside the app name.
			p := s.OwnerPage(t)
			p.Goto("/customers")
			san_e2e.Expect(p.TestID("app-icon").First()).ToBeVisible()
			h := brandRead(t, p)
			brandCheckHead(t, h, "/favicon.svg")
			if h.Width < 24 || h.Width > 32 {
				t.Fatalf("sidebar logo is %.0f px wide, want 28", h.Width)
			}
			stinShot(p, "ic1-shell-"+business+"-1280")
			pd := s.OwnerPage(t, Storage(map[string]string{"justmart_color_mode": "dark"}))
			pd.Goto("/customers")
			san_e2e.Expect(pd.TestID("app-icon").First()).ToBeVisible()
			brandCheckHead(t, brandRead(t, pd), "/favicon.svg")
			stinShot(pd, "ic1-shell-"+business+"-1280-dark")

			// Phone, dark: the same tab and home-screen icons. The kit's phone
			// shell has no brand (its top bar carries the page title), so the
			// phone shows the logo on the sign-in page.
			ph := s.OwnerPage(t, Phone(), Storage(map[string]string{"justmart_color_mode": "dark"}))
			ph.Goto("/customers")
			ph.TestID("bottom-menu").Click()
			san_e2e.Expect(ph.TestID("menu-drawer")).ToBeVisible()
			if h := brandRead(t, ph); strings.Join(h.Icons, " ") != "/favicon.svg /favicon-32.png /favicon-16.png" || h.Apple != "/apple-touch-icon.png" {
				t.Fatalf("phone head icons: %+v", h)
			}
			stinShot(ph, "ic1-shell-"+business+"-390-dark")
			pl := s.Page(t, Tokens{}, "", Phone(), Storage(map[string]string{"justmart_color_mode": "dark"}))
			pl.Goto("/login")
			san_e2e.Expect(pl.TestID("app-icon").First()).ToBeVisible()
			brandCheckHead(t, brandRead(t, pl), "/app-icon.svg")
			stinShot(pl, "ic1-login-"+business+"-390-dark")

			// The sign-in page shows the big (FULL) drawing.
			lp := s.Page(t, Tokens{}, "")
			lp.Goto("/login")
			san_e2e.Expect(lp.TestID("app-icon").First()).ToBeVisible()
			brandCheckHead(t, brandRead(t, lp), "/app-icon.svg")
			stinShot(lp, "ic1-login-"+business+"-1280")
		})
	}
}
