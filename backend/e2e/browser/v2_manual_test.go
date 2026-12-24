package browser

import (
	"strings"
	"testing"

	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
)

// The user manual (Panduan) at /manual: frontend_v2 opens the shop's own build
// from the menu, Akun on a phone and the "?" of every page. Helpers carry the
// prefix man.

// manOpen follows a link that opens the manual in a new tab: it must say so
// (target=_blank), and its address is opened in this page.
func manOpen(t *testing.T, p *san_e2e.Page, link san_e2e.Locator, want string) {
	t.Helper()
	san_e2e.Expect(link).ToBeVisible()
	if got := link.Attr("target"); got != "_blank" {
		t.Fatalf("%s: target = %q, want _blank (a new tab)", want, got)
	}
	href := link.Attr("href")
	if href != want {
		t.Fatalf("link href = %q, want %q", href, want)
	}
	p.Goto(href)
}

// manReady waits for the manual's page with the shop's badge (the phone top
// bar keeps it out of view, so it is read even when hidden).
func manReady(p *san_e2e.Page, badge string) {
	san_e2e.Expect(p.TestID("variant-badge").IncludeHidden()).ToHaveText(badge)
	san_e2e.Expect(p.CSS("main h1").First()).ToBeVisible()
}

// acceptance: MAN-4
func TestManual_PanduanOpensTheShopsOwnManual(t *testing.T) {
	t.Parallel()
	for _, c := range []struct{ business, path, badge string }{
		{"pharmacy", "/manual/apotek/", "Apotek"},
		{"retail", "/manual/toko/", "Toko"},
	} {
		t.Run(c.business, func(t *testing.T) {
			t.Parallel()
			s := NewShop(t, V2(), Business(c.business), WithManual())
			u := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir Panduan")
			tok := s.Login(t, u.Email, u.Password)
			wh := s.DefaultWarehouse(t, tok)

			// Desktop: the last item of the menu opens a new tab
			// (window.open, caught here) at the shop's build.
			p := s.Page(t, tok, wh)
			p.Goto("/orders")
			item := p.Role("link", "Panduan").Last()
			san_e2e.Expect(item).ToBeVisible()
			if got := item.Attr("href"); got != c.path {
				t.Fatalf("Panduan href = %q, want %q", got, c.path)
			}
			var ok bool
			p.Evaluate(`(window.open = (url, target) => { window.__opened = url + " " + target; return null; }, true)`, &ok)
			item.Click()
			var opened string
			p.Evaluate(`window.__opened || ""`, &opened)
			if opened != c.path+" _blank" {
				t.Fatalf("Panduan opened %q, want %q in a new tab", opened, c.path)
			}
			if !strings.HasSuffix(p.URL(), "/orders") {
				t.Fatalf("the app left its page: %s", p.URL())
			}
			p.Goto(c.path)
			manReady(p, c.badge)
			san_e2e.Expect(p.Text("Panduan Justmart").First()).ToBeVisible()

			// Phone: Akun (the profile page) has Panduan.
			ph := s.Page(t, tok, wh, Phone())
			ph.Goto("/profile")
			manOpen(t, ph, ph.TestID("profile-manual"), c.path)
			manReady(ph, c.badge)
			NoSideScroll(t, ph)
		})
	}
}

// acceptance: MAN-5
func TestManual_HelpOpensThePagesSection(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("retail"), WithManual())
	p := s.OwnerPage(t)

	p.Goto("/orders")
	manOpen(t, p, p.TestID("manual-help"), "/manual/toko/pesanan")
	manReady(p, "Toko")
	san_e2e.Expect(p.Role("heading", "Riwayat pesanan").First()).ToBeVisible()

	// A section: the page scrolls to its heading.
	p.Goto("/reports/profit-loss")
	manOpen(t, p, p.TestID("manual-help"), "/manual/toko/laporan-keuangan#laba-rugi")
	san_e2e.Expect(p.CSS("h2#laba-rugi")).ToBeVisible()
	var top float64
	p.Evaluate(`Math.round(document.getElementById("laba-rugi").getBoundingClientRect().top)`, &top)
	if top < 0 || top > 400 {
		t.Fatalf(`the "Laba rugi" heading is not in view (top = %v)`, top)
	}

	// The Kasir is full screen: its own bar has the "?".
	p.Goto("/pos")
	manOpen(t, p, p.TestID("manual-help"), "/manual/toko/kasir")
	san_e2e.Expect(p.CSS("h2#menerima-pembayaran")).ToBeVisible()
}

// acceptance: MAN-7
func TestManual_SearchWorksWithoutTheInternet(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("pharmacy"), WithManual())
	p := s.OwnerPage(t)

	// /manual sends a pharmacy to its own build.
	p.Goto("/manual")
	p.ExpectURL(`/manual/apotek/$`)
	manReady(p, "Apotek")

	var before int
	p.Evaluate(`performance.getEntriesByType("resource").length`, &before)
	p.Placeholder("Cari di panduan").First().Fill("kembalian")
	hit := p.TestID("search-hit").Filter("Menerima pembayaran").First()
	san_e2e.Expect(hit).ToBeVisible()
	san_e2e.Expect(hit).ToContainText("Menjual di Kasir")

	// The search asked nothing of any server, and everything the manual ever
	// loaded came from the shop's own server: no internet needed.
	var after int
	p.Evaluate(`performance.getEntriesByType("resource").length`, &after)
	if after != before {
		t.Fatalf("searching made %d requests", after-before)
	}
	var foreign string
	p.Evaluate(`performance.getEntriesByType("resource").map((e) => e.name).filter((n) => !n.startsWith(location.origin)).join(" ")`, &foreign)
	if foreign != "" {
		t.Fatalf("the manual loads files from outside the shop: %s", foreign)
	}

	hit.Click()
	p.ExpectURL(`/manual/apotek/kasir#menerima-pembayaran$`)
	san_e2e.Expect(p.CSS("h2#menerima-pembayaran")).ToBeVisible()
}

// manShotsLoaded fails unless every screenshot on the page has loaded at the
// width the page shows (the 390 one on a phone).
func manShotsLoaded(t *testing.T, p *san_e2e.Page, phone bool) {
	t.Helper()
	san_e2e.Expect(p.CSS("figure[data-shot] img").First()).ToBeVisible()
	var bad string
	// Lazy images load once scrolled to: bring each one into view first.
	p.Evaluate(`(async () => {
	  const imgs = [...document.querySelectorAll("figure[data-shot] img")];
	  for (const img of imgs) {
	    img.loading = "eager";
	    img.scrollIntoView();
	    if (!img.complete) await new Promise((r) => { img.onload = img.onerror = r; });
	  }
	  window.scrollTo(0, 0);
	  return imgs.filter((i) => !i.naturalWidth).map((i) => i.currentSrc || i.src).join(" ");
	})()`, &bad)
	if bad != "" {
		t.Fatalf("screenshots that did not load: %s", bad)
	}
	var srcs string
	p.Evaluate(`[...document.querySelectorAll("figure[data-shot] img")].map((i) => i.currentSrc).join(" ")`, &srcs)
	want := "-1280.webp"
	if phone {
		want = "-390.webp"
	}
	for _, src := range strings.Fields(srcs) {
		if !strings.HasSuffix(src, want) {
			t.Fatalf("screenshot %s, want the %s one", src, want)
		}
	}
}

// acceptance: MAN-10
func TestManual_StarterPagesInBothBuilds(t *testing.T) {
	t.Parallel()
	for _, c := range []struct {
		business, base string
		pharmacy       bool
	}{
		{"pharmacy", "/manual/apotek", true},
		{"retail", "/manual/toko", false},
	} {
		t.Run(c.business, func(t *testing.T) {
			t.Parallel()
			s := NewShop(t, V2(), Business(c.business), WithManual())
			p := s.OwnerPage(t)

			p.Goto(c.base + "/mulai")
			san_e2e.Expect(p.Role("heading", "Peran pengguna").First()).ToBeVisible()
			if c.pharmacy {
				san_e2e.Expect(p.Text("Apoteker").First()).ToBeVisible()
			} else {
				san_e2e.Expect(p.Text("Apoteker")).ToHaveCount(0)
			}
			manShotsLoaded(t, p, false)
			// Desktop: the page's table of contents; every page: prev / next.
			san_e2e.Expect(p.TestID("toc")).ToContainText("Peran pengguna")
			san_e2e.Expect(p.TestID("prev-next")).ToBeVisible()

			p.Goto(c.base + "/kasir")
			san_e2e.Expect(p.CSS("h2#menerima-pembayaran")).ToBeVisible()
			if c.pharmacy {
				san_e2e.Expect(p.Text("Lampirkan resep").First()).ToBeVisible()
			} else {
				san_e2e.Expect(p.Text("Lampirkan resep")).ToHaveCount(0)
			}
			manShotsLoaded(t, p, false)

			ph := s.OwnerPage(t, Phone())
			ph.Goto(c.base + "/kasir")
			san_e2e.Expect(ph.CSS("h2#menerima-pembayaran")).ToBeVisible()
			manShotsLoaded(t, ph, true)
			san_e2e.Expect(ph.TestID("prev-next")).ToBeVisible()
			NoSideScroll(t, ph)
		})
	}
}
