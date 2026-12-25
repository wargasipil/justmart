package browser

import (
	"fmt"
	"testing"
	"time"

	"github.com/wargasipil/san_e2e"

	financev1 "github.com/justmart/backend/gen/finance_iface/v1"
)

// Page widths on a desktop (San UI Kit 0.4.0, v2.0.4): detail and document
// pages use the whole content area, a create / edit form keeps its reading
// width, Profil keeps the kit's 720 px; a phone never scrolls sideways.

// Wide opens the page at 1920 x 1080.
func Wide() PageOption {
	return func(o *san_e2e.PageOptions) { o.Viewport = san_e2e.Viewport{Width: 1920, Height: 1080} }
}

type widthBox struct {
	Page, Area, Form float64
}

// widthOf measures the kit's page element, the area it sits in, and the
// first form inside it (0 when there is none).
func widthOf(p *san_e2e.Page) widthBox {
	var b widthBox
	p.Evaluate(`(() => {
		const page = document.querySelector('[data-testid="page"]');
		if (!page) return {Page: 0, Area: 0, Form: 0};
		const cs = getComputedStyle(page.parentElement);
		const area = page.parentElement.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
		const form = page.querySelector('form');
		return {Page: page.getBoundingClientRect().width, Area: area, Form: form ? form.getBoundingClientRect().width : 0};
	})()`, &b)
	return b
}

// widthSeed seeds one of each record the width pages show.
type widthSeed struct {
	product, po, sale, supplier, account             string
	productName, saleItem, supplierName, accountName string
}

func seedWidthShop(t *testing.T, s *Shop) widthSeed {
	t.Helper()
	m := marker()
	sup := s.Supplier(t, "WS"+m, "Pemasok Lebar "+m)
	a := s.Product(t, "WA-"+m, "Obat Lebar A "+m, "tablet", 3000, Unit("box", 30, 80000))
	b := s.Product(t, "WB-"+m, "Obat Lebar B "+m, "botol", 4000)
	s.Stock(t, b, "LB-"+m, 20, 2500)
	po := docSentPO(t, s, sup, a, b)
	sale := sellCashSale(t, s, 2, b)
	acc := finAccount(t, s, financev1.AccountType_ACCOUNT_TYPE_BANK, "Bank Lebar "+m, 500_000, 0)
	return widthSeed{
		product: a.GetId(), po: po.GetId(), sale: sale.GetId(), supplier: sup.GetId(), account: acc.GetId(),
		productName: a.GetName(), saleItem: b.GetName(), supplierName: sup.GetName(), accountName: acc.GetName(),
	}
}

// widthPages are the pages the card looks at: address, a text that shows
// once the page has loaded, the expected width class.
func widthPages(w widthSeed) []struct{ name, path, ready, kind string } {
	return []struct{ name, path, ready, kind string }{
		{"product", "/products/" + w.product, w.productName, "detail"},
		{"restock-order", "/purchasing/" + w.po, w.supplierName, "detail"},
		{"sale-order", "/orders/" + w.sale, w.saleItem, "detail"},
		{"supplier", "/inventory/suppliers/" + w.supplier, w.supplierName, "detail"},
		{"cashbank-account", "/cash-bank/" + w.account, w.accountName, "detail"},
		{"restock-form", "/purchasing/new", "", "form"},
		{"profile", "/profile", "", "reading"},
	}
}

func widthOpen(t *testing.T, p *san_e2e.Page, path, ready string) {
	t.Helper()
	p.Goto(path)
	if path == "/purchasing/new" {
		// On a phone the form page is a full-screen layer (position: fixed),
		// so the page element itself is 0 px tall once the form is in: wait
		// for the form, never for the page to be "visible" (that only held
		// when the check ran before the form mounted, and failed when the
		// form came first).
		san_e2e.Expect(p.TestID("page")).ToHaveCount(1)
		san_e2e.Expect(p.TestID("page").CSS("form")).ToBeVisible()
	} else {
		san_e2e.Expect(p.TestID("page")).ToBeVisible()
	}
	if ready != "" {
		san_e2e.Expect(p.TestID("page").Text(ready).First()).ToBeVisible()
	}
	time.Sleep(400 * time.Millisecond) // let the enter animation settle before measuring
}

// acceptance: WIDTH-2
func TestV2Width_DetailPagesFullAtWideScreen(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	w := seedWidthShop(t, s)
	for _, vp := range []struct {
		tag string
		opt PageOption
	}{{"1920", Wide()}, {"1280", func(*san_e2e.PageOptions) {}}} {
		p := s.OwnerPage(t, vp.opt)
		for _, pg := range widthPages(w) {
			widthOpen(t, p, pg.path, pg.ready)
			stinShot(p, fmt.Sprintf("width-%s-%s", pg.name, vp.tag))
			if pg.kind != "detail" {
				continue
			}
			b := widthOf(p)
			if b.Page < b.Area-2 {
				t.Errorf("%s at %s: the page is %.0f px in a %.0f px content area, want the whole area", pg.name, vp.tag, b.Page, b.Area)
			}
			if vp.tag == "1920" && b.Page <= 1200 {
				t.Errorf("%s at 1920: the page is only %.0f px wide", pg.name, b.Page)
			}
		}
	}
}

// acceptance: WIDTH-3
func TestV2Width_FormsKeepReadingWidth(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	p := s.OwnerPage(t, Wide())

	widthOpen(t, p, "/purchasing/new", "")
	b := widthOf(p)
	if b.Form == 0 || b.Form > 1000 {
		t.Errorf("the restock form at 1920 is %.0f px wide, want its reading width (<= 1000 px)", b.Form)
	}
	if b.Page < 1200 {
		t.Errorf("the restock form's page is %.0f px, want the full area around a centred form", b.Page)
	}

	widthOpen(t, p, "/profile", "")
	if b := widthOf(p); b.Page > 730 {
		t.Errorf("Profil at 1920 is %.0f px wide, want the kit's 720 px", b.Page)
	}
	widthOpen(t, p, "/notifications", "")
	stinShot(p, "width-notifications-1920")
	if b := widthOf(p); b.Page > 730 {
		t.Errorf("Notifikasi at 1920 is %.0f px wide, want the kit's 720 px", b.Page)
	}
}

// acceptance: WIDTH-4
func TestV2Width_PhoneNoSideScroll(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	w := seedWidthShop(t, s)
	p := s.OwnerPage(t, Phone())
	for _, pg := range widthPages(w) {
		widthOpen(t, p, pg.path, pg.ready)
		NoSideScroll(t, p)
		stinShot(p, "width-"+pg.name+"-390")
	}
}
