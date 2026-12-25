package browser

import (
	"fmt"
	"testing"
	"time"

	"github.com/wargasipil/san_e2e"
)

// v2.1.1 (card BF3): the product page's Ringkasan is readable at every width.
// At 1200 px the summary tiles cut their values ("Rp 1…", "16 Jun 2…") and the
// Riwayat list's "Harga modal terakhir" label stood one letter a line next to a
// multi-unit cost; the Saldo awal dialog cut its date ("Kam, 24 Des 202").
// Helpers carry the prefix fit.

// fitCut lists every cut text on the page's product summary: a tile value
// wider than its box, a fact label narrower than a word, a cost line cut.
const fitCut = `(() => {
  const out = [];
  const root = document.querySelector('[data-testid=panel-summary]') || document;
  const tiles = root.querySelectorAll('[data-testid=summary-tile]');
  if (tiles.length !== 4) out.push('tiles ' + tiles.length);
  for (const tile of tiles) {
    const box = tile.children[1] && tile.children[1].firstElementChild; // the kit's value span (truncate)
    if (!box) { out.push('tile without value'); continue; }
    if (box.scrollWidth > box.clientWidth + 1) out.push('tile ' + box.textContent + ' ' + box.scrollWidth + '>' + box.clientWidth);
  }
  for (const dt of root.querySelectorAll('[data-testid=fact-list] dt')) {
    const r = dt.getBoundingClientRect();
    if (r.width < 80) out.push('label ' + dt.textContent + ' ' + Math.round(r.width) + 'px wide');
  }
  for (const dd of root.querySelectorAll('[data-testid=fact-list] dd')) {
    if (dd.scrollWidth > dd.clientWidth + 1) out.push('value ' + dd.textContent);
  }
  return out;
})()`

func fitExpectWhole(t *testing.T, p *san_e2e.Page, where string) {
	t.Helper()
	san_e2e.Expect(p.TestID("summary-tile").First()).ToBeVisible()
	san_e2e.Expect(p.Text("/Harga modal terakhir/").First()).ToBeVisible()
	time.Sleep(300 * time.Millisecond)
	var cut []string
	p.Evaluate(fitCut, &cut)
	if len(cut) > 0 {
		t.Fatalf("%s: cut text %q", where, cut)
	}
	// The multi-unit last cost is one unit a line, under its label.
	var lines int
	p.Evaluate(`[...document.querySelectorAll('[data-testid=fact-list] dt')].find(d => d.textContent.trim() === 'Harga modal terakhir').nextElementSibling.querySelectorAll('span').length`, &lines)
	if lines != 3 {
		t.Fatalf("%s: last cost lines = %d, want 3 (tablet, strip, box)", where, lines)
	}
}

// fitShotHistory scrolls the Riwayat list into view for a second shot.
func fitShotHistory(p *san_e2e.Page, name string) {
	var ok bool
	p.Evaluate(`(() => { const d = [...document.querySelectorAll('[data-testid=fact-list] dt')].find(d => d.textContent.trim() === 'Harga modal terakhir'); if (d) d.scrollIntoView({block: 'center'}); return !!d })()`, &ok)
	time.Sleep(300 * time.Millisecond)
	stinShot(p, name)
}

// acceptance: PSPLIT-9
func TestV2Fit_ProductSummaryWholeAtEveryWidth(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("pharmacy"))
	m := marker()
	sup := s.Supplier(t, "FT"+m[len(m)-4:], "PBF Lebar "+m)
	p := s.Product(t, "FT"+m, "Amoxicillin Trihydrate 500 mg "+m, "kapsul", 1_250_000,
		Unit("strip", 10, 12_000_000), Unit("box", 100, 115_000_000))
	s.Stock(t, p, "FT-L"+m, 125_000, 9_200)
	expReceived(t, s, p, sup, 20, 9_350, "FT-R"+m)
	pspSoonLot(t, s, p, "FT-S"+m) // the nearest expiry tile shows a date

	// One desktop page, resized (a page per width costs 100-250 MB).
	pg := s.OwnerPage(t, pspSize(1024, 768))
	for _, w := range []int{1024, 1200, 1280} {
		pspResize(t, pg, w, 800)
		pg.Goto("/products/" + p.GetId())
		fitExpectWhole(t, pg, fmt.Sprintf("product page %d", w))
		stinShot(pg, fmt.Sprintf("fit-product-%d", w))
		fitShotHistory(pg, fmt.Sprintf("fit-product-%d-riwayat", w))
	}
	// The products list's side panel (1280 px and wider).
	for _, w := range []int{1280, 1440} {
		pspResize(t, pg, w, 900)
		pg.Goto("/products?q=" + m + "&view=" + p.GetId())
		san_e2e.Expect(pg.TestID("panel-title")).ToHaveText(p.GetName())
		fitExpectWhole(t, pg, fmt.Sprintf("split panel %d", w))
		stinShot(pg, fmt.Sprintf("fit-split-%d", w))
		fitShotHistory(pg, fmt.Sprintf("fit-split-%d-riwayat", w))
	}
	phone := s.OwnerPage(t, Phone())
	phone.Goto("/products/" + p.GetId())
	fitExpectWhole(t, phone, "product page 390")
	stinShot(phone, "fit-product-390")
	fitShotHistory(phone, "fit-product-390-riwayat")
}

// acceptance: FIN-63
func TestV2Fit_OpeningDialogDateWhole(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	kasID, kasName := p7DefaultCash(t, s)
	check := func(pg *san_e2e.Page, name string) {
		t.Helper()
		pg.Goto("/cash-bank/" + kasID + "?opening=1")
		dlg := pg.Role("dialog", "Saldo awal "+kasName)
		san_e2e.Expect(dlg).ToBeVisible()
		time.Sleep(400 * time.Millisecond)
		var cut []string
		pg.Evaluate(`[...document.querySelectorAll('[role=dialog] input')].filter(i => i.value && i.scrollWidth > i.clientWidth + 1).map(i => i.value)`, &cut)
		if len(cut) > 0 {
			t.Fatalf("%s: cut input %q", name, cut)
		}
		var date string
		pg.Evaluate(`[...document.querySelectorAll('[role=dialog] input')].map(i => i.value).find(v => /\d{4}$/.test(v)) || ""`, &date)
		if date == "" {
			t.Fatalf("%s: no date with its year in the dialog", name)
		}
		stinShot(pg, "fit-opening-"+name)
	}
	pg := s.OwnerPage(t, pspSize(1280, 800))
	check(pg, "1280")
	pspResize(t, pg, 1024, 768)
	check(pg, "1024")
	check(s.OwnerPage(t, Phone()), "390")
}
