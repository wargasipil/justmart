package browser

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
)

// Card FB1 (San's v2.0.0 feedback): Kategori sits under Produk / Obat in the
// menu (its address is /products/categories; the v2.0 /inventory/categories
// links still open it), Gudang sits with the owner's tools, and detail and
// document pages use the whole width beside the menu on a desktop while
// forms keep their reading width.

// layShot saves a screenshot once the page has settled.
func layShot(p *san_e2e.Page, name string) {
	p.Evaluate(`new Promise(r => setTimeout(r, 700))`, nil)
	dir := filepath.Join("e2e-artifacts", "shots")
	_ = os.MkdirAll(dir, 0o755)
	p.Screenshot(filepath.Join(dir, name+".png"))
}

// layMenu opens every parent of the menu under root, one at a time (one is
// open at a time), and returns each top-level entry with its pages:
// "nav-catalog" -> ["Obat", "/products", "/products/categories"]; a plain page
// is its own entry with its label.
func layMenu(t *testing.T, p *san_e2e.Page, root string) map[string][]string {
	t.Helper()
	var raw string
	p.Evaluate(`(async () => {
		const root = document.querySelector(`+"`"+root+"`"+`);
		const out = {};
		const wait = () => new Promise((r) => setTimeout(r, 150));
		// Top-level entries only, taken before any click (opening one parent
		// closes the other and takes its pages out of the page).
		const top = [...root.querySelectorAll("ul > li")].filter((li) => !li.parentElement.closest("li"));
		for (const li of top) {
			const own = li.querySelector(":scope > a, :scope > button");
			if (!own || !own.dataset.testid) continue;
			// The sidebar marks entries "nav-", the phone drawer "menu-".
			const key = own.dataset.testid.replace(/^(nav|menu)-/, "nav-");
			if (own.tagName === "A") {
				out[key] = [own.textContent.trim()];
				continue;
			}
			if (own.getAttribute("aria-expanded") !== "true") { own.click(); await wait(); }
			const list = document.getElementById(own.getAttribute("aria-controls"));
			out[key] = [own.textContent.trim(), ...[...(list ? list.querySelectorAll("a") : [])].map((a) => a.getAttribute("href") + "=" + a.textContent.trim())];
		}
		return JSON.stringify(out);
	})()`, &raw)
	out := map[string][]string{}
	if err := json.Unmarshal([]byte(raw), &out); err != nil {
		t.Fatalf("menu %s: %v (%q)", root, err, raw)
	}
	return out
}

// layCheckMenu asserts the FB1 layout of a menu read by layMenu.
func layCheckMenu(t *testing.T, menu map[string][]string, catalog, list string) {
	t.Helper()
	want := []string{catalog, "/products=" + list, "/products/categories=Kategori"}
	if got := menu["nav-catalog"]; !slices.Equal(got, want) {
		t.Errorf("Produk group = %v, want %v (menu %v)", got, want, menu)
	}
	for _, page := range menu["nav-inventory"] {
		if page == "/products/categories=Kategori" || page == "/warehouses=Gudang" || page == "/inventory/categories=Kategori" {
			t.Errorf("Inventori still holds %s: %v", page, menu["nav-inventory"])
		}
	}
	if _, ok := menu["nav-/warehouses"]; !ok {
		t.Errorf("Gudang is not a top-level entry beside Pengguna and Pengaturan: %v", menu)
	}
	if _, ok := menu["nav-/products"]; ok {
		t.Errorf("the catalog list is still a top-level entry for the owner: %v", menu)
	}
}

// acceptance: MENU-3
func TestV2Menu_CatalogGroupAndGudang(t *testing.T) {
	t.Parallel()
	for _, c := range []struct{ business, catalog, list string }{
		{"pharmacy", "Obat", "Daftar obat"},
		{"retail", "Produk", "Daftar produk"},
	} {
		t.Run(c.business, func(t *testing.T) {
			t.Parallel()
			s := NewShop(t, V2(), Business(c.business))

			p := s.OwnerPage(t)
			p.Goto("/products")
			san_e2e.Expect(p.TestID("nav-catalog")).ToBeVisible()
			layCheckMenu(t, layMenu(t, p, `nav[aria-label="Navigasi utama"]`), c.catalog, c.list)
			// Kategori is current on its page, inside the open group.
			p.Goto("/products/categories")
			san_e2e.Expect(p.TestID("nav-/products/categories")).ToHaveAttr("aria-current", "page")
			layShot(p, "fb1-menu-"+c.business+"-1280")

			ph := s.OwnerPage(t, Phone())
			ph.Goto("/products")
			ph.TestID("bottom-menu").Click()
			san_e2e.Expect(ph.TestID("menu-drawer")).ToBeVisible()
			layCheckMenu(t, layMenu(t, ph, `[data-testid="menu-drawer"]`), c.catalog, c.list)
			layShot(ph, "fb1-menu-"+c.business+"-390")

			// The till cannot open Kategori: its catalog stays one plain entry.
			kasir := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir "+marker())
			kp := s.Page(t, s.Login(t, kasir.Email, kasir.Password), s.MainWarehouse)
			kp.Goto("/")
			san_e2e.Expect(kp.TestID("nav-/products")).ToContainText(c.catalog)
			san_e2e.Expect(kp.TestID("nav-catalog")).ToHaveCount(0)
		})
	}
}

// acceptance: MENU-5
func TestV2Menu_OldCategoryLinksRedirect(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("pharmacy"))
	m := marker()
	cat := rpc(retCategories(s).CreateCategory(context.Background(), connect.NewRequest(&inventoryv1.CreateCategoryRequest{Name: "Antibiotik " + m}))).Must(t, "CreateCategory").GetCategory()
	for _, phone := range []bool{false, true} {
		opts := []PageOption{}
		if phone {
			opts = append(opts, Phone())
		}
		p := s.OwnerPage(t, opts...)
		p.Goto("/inventory/categories")
		p.ExpectURL(`/products/categories$`)
		san_e2e.Expect(p.Text("Antibiotik " + m).First()).ToBeVisible()
		p.Goto("/inventory/categories/" + cat.GetId())
		p.ExpectURL(`/products/categories/` + cat.GetId() + `$`)
		san_e2e.Expect(p.Role("heading", "Antibiotik "+m).First()).ToBeVisible()
		san_e2e.Expect(p.Text("Halaman tidak ditemukan")).ToHaveCount(0)
		if phone {
			NoSideScroll(t, p)
		}
	}
}

// layWide opens url at 1920 and checks the page spans the width beside the
// sidebar (or stays narrow when wide is false).
func layWide(t *testing.T, p *san_e2e.Page, url, ready, name string, wide bool) {
	t.Helper()
	p.Goto(url)
	san_e2e.Expect(p.Text(ready).First()).ToBeVisible()
	side := p.TestID("sidebar").BoundingBox()
	sel := `[data-testid="page"], [data-testid="count-sheet"]`
	if !wide {
		// Since San UI Kit 0.4.0 (card KU1) a form page sits in the full-width
		// "detail" page and the kit's FormPage keeps its own reading width.
		sel = `[data-testid="page"] form`
	}
	page := p.CSS(sel).First().BoundingBox()
	room := 1920 - (side.X + side.Width)
	if wide {
		// The page starts by the sidebar and takes (almost) all the room; the
		// kit's "detail" width was 960 px centred.
		if page.Width < room*0.9 || page.X > side.X+side.Width+80 {
			t.Errorf("%s: page %.0f px wide at x=%.0f, the room beside the sidebar is %.0f px", name, page.Width, page.X, room)
		}
	} else if page.Width > 1000 {
		t.Errorf("%s: a form is %.0f px wide at 1920, want its reading width", name, page.Width)
	}
	layShot(p, "fb1-"+name+"-1920")
}

// layNarrow opens url at 1920 and checks the page is at most max px wide
// (the kit's "form" width, 720 px).
func layNarrow(t *testing.T, p *san_e2e.Page, url, ready, name string, max float64) {
	t.Helper()
	p.Goto(url)
	san_e2e.Expect(p.Text(ready).First()).ToBeVisible()
	if w := p.TestID("page").BoundingBox().Width; w > max {
		t.Errorf("%s: page %.0f px wide at 1920, want at most %.0f (width=\"form\")", name, w, max)
	}
	layShot(p, "ku1-"+name+"-1920")
}

// acceptance: SHELL-1, SHELL-2
func TestV2Shell_DetailPagesFullWidth(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("pharmacy"))
	m := marker()
	sup := s.Supplier(t, "SP"+m, "PBF Lebar "+m)
	a := s.Product(t, "PA-"+m, "Amoxicillin "+m, "tablet", 1500, Unit("box", 30, 40000))
	b := s.Product(t, "PB-"+m, "Paracetamol "+m, "strip", 5000)
	s.Stock(t, a, "LA"+m, 90, 1000)
	s.Stock(t, b, "LB"+m, 40, 3000)
	sale := sellCashSale(t, s, 2, b)
	po := docSentPO(t, s, sup, a, b)
	cat := rpc(retCategories(s).CreateCategory(context.Background(), connect.NewRequest(&inventoryv1.CreateCategoryRequest{Name: "Antibiotik " + m}))).Must(t, "CreateCategory").GetCategory()

	w := s.OwnerPage(t, func(o *san_e2e.PageOptions) { o.Viewport = san_e2e.Viewport{Width: 1920, Height: 1080} })
	layWide(t, w, "/products/"+a.GetId(), "Ringkasan", "product", true)
	layWide(t, w, "/inventory/suppliers/"+sup.GetId(), "Ringkasan", "supplier", true)
	layWide(t, w, "/orders/"+sale.GetId(), sale.GetSaleNo(), "order", true)
	layWide(t, w, "/purchasing/"+po.GetId(), po.GetPoNo(), "restock", true)
	layWide(t, w, "/products/categories/"+cat.GetId(), "Ringkasan", "category", true)
	// Forms keep their reading width.
	layWide(t, w, "/purchasing/new", "Buat PO", "po-form", false)
	layWide(t, w, "/products/"+a.GetId()+"/edit", "Simpan", "product-form", false)

	// 1280: the same pages, for the report.
	n := s.OwnerPage(t)
	for name, url := range map[string]string{
		"product":  "/products/" + a.GetId(),
		"supplier": "/inventory/suppliers/" + sup.GetId(),
		"order":    "/orders/" + sale.GetId(),
		"restock":  "/purchasing/" + po.GetId(),
		"category": "/products/categories/" + cat.GetId(),
	} {
		n.Goto(url)
		san_e2e.Expect(n.TestID("page")).ToBeVisible()
		layShot(n, "fb1-"+name+"-1280")
	}
}

// acceptance: SHELL-3
func TestV2Shell_ProfileAndNotificationsAtFormWidth(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("pharmacy"))
	w := s.OwnerPage(t, func(o *san_e2e.PageOptions) { o.Viewport = san_e2e.Viewport{Width: 1920, Height: 1080} })
	layNarrow(t, w, "/profile", "Profil saya", "profile", 760)
	layNarrow(t, w, "/notifications", "Notifikasi", "notifications", 760)
}

// layDocTabs checks a Rincian | Riwayat document (kit 0.4.0, card KU1): the
// status track sits above the tabs, Rincian is a plain panel holding the
// document (no second card around its cards), ?tab=riwayat shows Riwayat.
func layDocTabs(t *testing.T, p *san_e2e.Page, url, ready, name string, track bool) {
	t.Helper()
	p.Goto(url)
	san_e2e.Expect(p.Text(ready).First()).ToBeVisible()
	san_e2e.Expect(p.TestID("panel-rincian").TestID("detail-document")).ToBeVisible()
	var wrapped bool
	p.Evaluate(`!!document.querySelector('[data-testid="detail-document"]').closest('[data-testid="detail-card"]')`, &wrapped)
	if wrapped {
		t.Errorf("%s: the document's cards sit inside another card", name)
	}
	if track {
		var above bool
		p.Evaluate(`(() => { const tr = document.querySelector('[data-testid="po-track"]'); const pn = document.querySelector('[data-testid="panel-rincian"]'); return !!tr && !!pn && !pn.contains(tr) && !!(tr.compareDocumentPosition(pn) & Node.DOCUMENT_POSITION_FOLLOWING); })()`, &above)
		if !above {
			t.Errorf("%s: the status track is not above the tabs", name)
		}
	}
	p.Goto(url + "?tab=riwayat")
	san_e2e.Expect(p.TestID("panel-riwayat")).ToBeVisible()
	if p.TestID("detail-document").Count() != 0 {
		t.Errorf("%s: Riwayat still shows the document", name)
	}
}

// acceptance: SHELL-4
func TestV2Shell_DocumentTabsInPlainPanel(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("pharmacy"))
	m := marker()
	sup := s.Supplier(t, "SQ"+m, "PBF Dokumen "+m)
	a := s.Product(t, "QA-"+m, "Amoxicillin "+m, "tablet", 1500, Unit("box", 30, 40000))
	b := s.Product(t, "QB-"+m, "Paracetamol "+m, "strip", 5000)
	s.Stock(t, b, "QB"+m, 40, 3000)
	sale := sellCashSale(t, s, 2, b)
	po := docSentPO(t, s, sup, a, b)
	ret := retHold(t, s, retLot(t, s, a, sup, "RQ"+m, 60, 1000), 5)

	pages := map[string][2]string{
		"product": {"/products/" + a.GetId(), "Ringkasan"},
		"restock": {"/purchasing/" + po.GetId(), po.GetPoNo()},
		"riwayat": {"/purchasing/" + po.GetId() + "?tab=riwayat", po.GetPoNo()},
		"return":  {"/supplier-returns/" + ret.GetId(), ret.GetReturnNo()},
		"po-form": {"/purchasing/new", "Buat PO"},
		"profile": {"/profile", "Profil saya"},
	}
	for _, size := range []struct {
		name string
		opt  PageOption
	}{
		{"1280", func(o *san_e2e.PageOptions) {}},
		{"1920", func(o *san_e2e.PageOptions) { o.Viewport = san_e2e.Viewport{Width: 1920, Height: 1080} }},
		{"390", Phone()},
	} {
		p := s.OwnerPage(t, size.opt)
		if size.name == "1280" {
			layDocTabs(t, p, "/purchasing/"+po.GetId(), po.GetPoNo(), "restock", true)
			layDocTabs(t, p, "/orders/"+sale.GetId(), sale.GetSaleNo(), "order", false)
			layDocTabs(t, p, "/supplier-returns/"+ret.GetId(), ret.GetReturnNo(), "return", false)
		}
		for name, pg := range pages {
			p.Goto(pg[0])
			san_e2e.Expect(p.Text(pg[1]).First()).ToBeVisible()
			if size.name == "390" {
				NoSideScroll(t, p)
			}
			layShot(p, "ku1-"+name+"-"+size.name)
		}
	}
}
