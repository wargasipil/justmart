package browser

import (
	"context"
	"net/url"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/chromedp/cdproto/emulation"
	"github.com/chromedp/chromedp"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
)

// The products list's split view (card PSV1), frontend_v2: a row click on a
// desktop at least 1280 px wide opens the product's page beside the list
// (?view=<id>&vtab=<tab>); narrower screens open the full page as before.
// Helpers carry the prefix psp.

// pspSize opens a page at width x height.
func pspSize(w, h int) PageOption {
	return func(o *san_e2e.PageOptions) { o.Viewport = san_e2e.Viewport{Width: w, Height: h} }
}

// pspSoonLot puts a lot of p that expires in 60 days on the shelf (the
// product page warns about it and marks the Stok group).
func pspSoonLot(t *testing.T, s *Shop, p *inventoryv1.Product, batch string) {
	t.Helper()
	rpc(s.As.Batches.CreateBatch(context.Background(), connect.NewRequest(&inventoryv1.CreateBatchRequest{
		ProductId: p.GetId(), BatchNumber: batch, ExpiryDate: time.Now().AddDate(0, 0, 60).Format("2006-01-02"), CostPrice: 500, InitialQuantity: 30,
	}))).Must(t, "CreateBatch")
}

// pspTrio seeds three products that sort A, B, C under one search word.
func pspTrio(t *testing.T, s *Shop, m string) (a, b, c *inventoryv1.Product) {
	t.Helper()
	a = s.Product(t, "SA"+m, "Split "+m+" A", "strip", 8200)
	b = s.Product(t, "SB"+m, "Split "+m+" B", "strip", 6500)
	c = s.Product(t, "SC"+m, "Split "+m+" C", "strip", 3000)
	s.Stock(t, a, "LA-"+m, 180, 5800)
	s.Stock(t, b, "LB-"+m, 96, 4000)
	return a, b, c
}

// pspRow is the list's row of a product.
func pspRow(p *san_e2e.Page, name string) san_e2e.Locator {
	return p.TestID("data-row").Filter(name)
}

// pspQuery reads one parameter of the page's address.
func pspQuery(t *testing.T, p *san_e2e.Page, key string) string {
	t.Helper()
	u, err := url.Parse(p.URL())
	if err != nil {
		t.Fatalf("url %q: %v", p.URL(), err)
	}
	return u.Query().Get(key)
}

// pspExpectParam waits until the address has key=want ("" = absent).
func pspExpectParam(t *testing.T, p *san_e2e.Page, key, want string) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for pspQuery(t, p, key) != want {
		if time.Now().After(deadline) {
			t.Fatalf("?%s=%q, want %q (url %s)", key, pspQuery(t, p, key), want, p.URL())
		}
		time.Sleep(100 * time.Millisecond)
	}
}

func pspShot(p *san_e2e.Page, name string) {
	time.Sleep(600 * time.Millisecond) // menus, panels and toasts finish animating
	stinShot(p, "psplit-"+name)
}

// acceptance: PSPLIT-1
func TestV2Split_RowOpensPanelAndCloses(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("pharmacy"))
	m := marker()
	a, b, _ := pspTrio(t, s, m)
	sup := s.Supplier(t, "SP"+m[len(m)-4:], "PBF Split "+m)
	expReceived(t, s, b, sup, 10, 4200, "RS-"+m)

	p := s.OwnerPage(t)
	p.Goto("/products?q=" + m)
	// The user's own Kolom: Pemasok terakhir turned on.
	p.TestID("table-menu").Click()
	p.Role("menuitemcheckbox", "Pemasok terakhir").Click()
	p.Press("Escape")
	san_e2e.Expect(p.CSS("th").Filter("/^Pemasok terakhir$/")).ToBeVisible()
	san_e2e.Expect(p.TestID("product-split")).ToHaveCount(0)

	pspRow(p, a.GetName()).Click()
	san_e2e.Expect(p.TestID("product-split")).ToBeVisible()
	san_e2e.Expect(p.TestID("panel-title")).ToHaveText(a.GetName())
	san_e2e.Expect(p.TestID("product-panel").TestID("panel-summary")).ToBeVisible()
	san_e2e.Expect(p.TestID("panel-tab-summary")).ToHaveAttr("aria-current", "true")
	pspExpectParam(t, p, "view", a.GetId())
	if q := pspQuery(t, p, "q"); q != m {
		t.Fatalf("the search left the address: q=%q", q)
	}
	// The list keeps only Nama, Stok and Harga (+ the row's "...").
	var heads []string
	p.Evaluate(`[...document.querySelectorAll("[data-testid=split-list] th")].map(th => th.textContent.trim()).filter(Boolean)`, &heads)
	if strings.Join(heads, "|") != "Nama|Stok|Harga" {
		t.Fatalf("list columns while the panel is open: %q", heads)
	}
	san_e2e.Expect(p.CSS("tr:has([data-open-row])")).ToContainText(a.GetName())
	san_e2e.Expect(p.TestID("split-hint")).ToContainText("halaman penuh")
	san_e2e.Expect(p.TestID("panel-full")).ToHaveText("Buka halaman penuh")
	san_e2e.Expect(p.TestID("panel-edit")).ToBeVisible()
	pspShot(p, "panel-summary-1280")

	// The row "...": Buka halaman penuh / Ubah / Arsipkan.
	pspRow(p, b.GetName()).Role("button", "Aksi untuk "+b.GetName()).Click()
	san_e2e.Expect(p.Role("menuitem", "Buka halaman penuh")).ToBeVisible()
	san_e2e.Expect(p.Role("menuitem", "Ubah")).ToBeVisible()
	san_e2e.Expect(p.Role("menuitem", "Arsipkan")).ToBeVisible()
	pspShot(p, "row-menu-1280")
	p.Press("Escape")
	san_e2e.Expect(p.Role("menuitem", "Buka halaman penuh")).ToHaveCount(0)

	// A click on another row (its name too) moves the panel there.
	pspRow(p, b.GetName()).Role("link", b.GetName()).Click()
	san_e2e.Expect(p.TestID("panel-title")).ToHaveText(b.GetName())
	pspExpectParam(t, p, "view", b.GetId())

	// X closes: the list is back to full width with its Kolom set.
	p.TestID("panel-close").Click()
	san_e2e.Expect(p.TestID("product-split")).ToHaveCount(0)
	pspExpectParam(t, p, "view", "")
	san_e2e.Expect(p.CSS("th").Filter("/^Pemasok terakhir$/")).ToBeVisible()
	san_e2e.Expect(p.CSS("th").Filter("/^Kategori$/")).ToBeVisible()
	san_e2e.Expect(pspRow(p, b.GetName())).ToContainText(sup.GetName())
	// and a row click opens it again
	pspRow(p, a.GetName()).Click()
	san_e2e.Expect(p.TestID("panel-title")).ToHaveText(a.GetName())

	// A refresh keeps the panel (it is in the address).
	p.Reload()
	san_e2e.Expect(p.TestID("panel-title")).ToHaveText(a.GetName())

	// 1920: the same split, wider.
	w := s.OwnerPage(t, pspSize(1920, 1080))
	w.Goto("/products?q=" + m + "&view=" + a.GetId())
	san_e2e.Expect(w.TestID("panel-title")).ToHaveText(a.GetName())
	pspShot(w, "panel-summary-1920")
}

// acceptance: PSPLIT-2
func TestV2Split_KeysKeepTheTab(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("pharmacy"))
	m := marker()
	a, b, c := pspTrio(t, s, m)
	pspSoonLot(t, s, a, "SOON-"+m)

	p := s.OwnerPage(t)
	p.Goto("/products?q=" + m)
	pspRow(p, a.GetName()).Click()
	san_e2e.Expect(p.TestID("panel-title")).ToHaveText(a.GetName())
	// the expiring lot: the warning bar and the dot on the Stok group
	san_e2e.Expect(p.TestID("product-panel")).ToContainText("kedaluwarsa")
	san_e2e.Expect(p.TestID("panel-dot-group-2")).ToBeVisible()

	p.TestID("panel-tab-group-2").Click()
	p.TestID("panel-tabitem-batches").Click()
	san_e2e.Expect(p.TestID("product-panel").TestID("panel-batches")).ToBeVisible()
	san_e2e.Expect(p.TestID("panel-tab-group-2")).ToContainText("Stok · Batch")
	pspExpectParam(t, p, "vtab", "batches")
	p.TestID("panel-tab-group-2").Click()
	san_e2e.Expect(p.TestID("panel-tabitem-movements")).ToBeVisible()
	pspShot(p, "panel-batches-menu-1280")
	p.Press("Escape")
	san_e2e.Expect(p.TestID("panel-tabitem-movements")).ToHaveCount(0)

	// Down: the next row, still on Batch; Up comes back; the edges stop.
	p.Press("ArrowDown")
	san_e2e.Expect(p.TestID("panel-title")).ToHaveText(b.GetName())
	san_e2e.Expect(p.TestID("product-panel").TestID("panel-batches")).ToBeVisible()
	pspExpectParam(t, p, "view", b.GetId())
	pspExpectParam(t, p, "vtab", "batches")
	san_e2e.Expect(p.CSS("tr:has([data-open-row])")).ToContainText(b.GetName())
	p.Press("ArrowDown")
	san_e2e.Expect(p.TestID("panel-title")).ToHaveText(c.GetName())
	p.Press("ArrowDown") // the page's last row: stays
	time.Sleep(300 * time.Millisecond)
	san_e2e.Expect(p.TestID("panel-title")).ToHaveText(c.GetName())
	p.Press("ArrowUp")
	san_e2e.Expect(p.TestID("panel-title")).ToHaveText(b.GetName())
	san_e2e.Expect(p.TestID("product-panel").TestID("panel-batches")).ToBeVisible()

	// Enter: B's full page, on Batch.
	p.Press("Enter")
	p.ExpectURL(`/products/` + b.GetId() + `\?tab=batches$`)
	san_e2e.Expect(p.TestID("product-split")).ToHaveCount(0)
	san_e2e.Expect(p.TestID("tab-batches")).ToHaveAttr("aria-current", "true")
	// Back: the list with B open; Esc closes the panel.
	p.Back()
	san_e2e.Expect(p.TestID("panel-title")).ToHaveText(b.GetName())
	p.Press("Escape")
	san_e2e.Expect(p.TestID("product-split")).ToHaveCount(0)
	pspExpectParam(t, p, "view", "")
	pspExpectParam(t, p, "q", m)
}

// acceptance: PSPLIT-3
func TestV2Split_FullPageAndBack(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	prods := lblCatalog(t, s, "Penuh "+m, "PN", 42)
	x, y := prods[40], prods[41] // page 2

	p := s.OwnerPage(t)
	p.Goto("/products?q=" + m + "&page=2")
	san_e2e.Expect(p.TestID("data-row")).ToHaveCount(2)
	pspRow(p, x.GetName()).Click()
	san_e2e.Expect(p.TestID("panel-title")).ToHaveText(x.GetName())

	// the panel's Buka halaman penuh
	p.TestID("panel-full").Click()
	p.ExpectURL(`/products/` + x.GetId() + `$`)
	san_e2e.Expect(p.TestID("detail-rail")).ToBeVisible()
	p.Back()
	san_e2e.Expect(p.TestID("panel-title")).ToHaveText(x.GetName())
	pspExpectParam(t, p, "q", m)
	pspExpectParam(t, p, "page", "2")
	pspExpectParam(t, p, "view", x.GetId())

	// the row "..." > Buka halaman penuh
	pspRow(p, y.GetName()).Role("button", "Aksi untuk "+y.GetName()).Click()
	p.Role("menuitem", "Buka halaman penuh").Click()
	p.ExpectURL(`/products/` + y.GetId() + `$`)
	p.Back()
	san_e2e.Expect(p.TestID("panel-title")).ToHaveText(x.GetName())
	pspExpectParam(t, p, "page", "2")
	pspExpectParam(t, p, "q", m)
	// Retail words: Produk.
	san_e2e.Expect(p.Role("heading", "Produk").First()).ToBeVisible()
	pspShot(p, "retail-panel-1280")
}

// acceptance: PSPLIT-4
func TestV2Split_NarrowOpensFullPage(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("pharmacy"))
	m := marker()
	a, b, _ := pspTrio(t, s, m)

	for _, c := range []struct {
		name string
		opt  PageOption
		prod *inventoryv1.Product
	}{{"1024", pspSize(1024, 768), a}, {"390", Phone(), b}} {
		p := s.OwnerPage(t, c.opt)
		p.Goto("/products?q=" + m)
		if c.name == "390" {
			san_e2e.Expect(p.TestID("data-card").Filter(c.prod.GetName())).ToBeVisible()
		} else {
			san_e2e.Expect(pspRow(p, c.prod.GetName())).ToBeVisible()
		}
		pspShot(p, "list-"+c.name)
		san_e2e.Expect(p.TestID("product-split")).ToHaveCount(0)
		san_e2e.Expect(p.CSS("[data-scope=splitter]")).ToHaveCount(0)
		if c.name == "390" {
			p.TestID("data-card").Filter(c.prod.GetName()).Click()
		} else {
			pspRow(p, c.prod.GetName()).Click()
		}
		p.ExpectURL(`/products/` + c.prod.GetId() + `$`)
		san_e2e.Expect(p.CSS("[data-scope=splitter]")).ToHaveCount(0)
		// a ?view= link opened on a narrow screen shows the list, no panel
		p.Goto("/products?q=" + m + "&view=" + c.prod.GetId())
		pspExpectParam(t, p, "view", "")
		san_e2e.Expect(p.CSS("[data-scope=splitter]")).ToHaveCount(0)
	}

	// Narrowing the window below 1280 while open closes the panel.
	w := s.OwnerPage(t)
	w.Goto("/products?q=" + m)
	pspRow(w, a.GetName()).Click()
	san_e2e.Expect(w.TestID("product-split")).ToBeVisible()
	pspResize(t, w, 1100, 720)
	san_e2e.Expect(w.TestID("product-split")).ToHaveCount(0)
	pspExpectParam(t, w, "view", "")
	san_e2e.Expect(pspRow(w, a.GetName())).ToBeVisible()
}

// acceptance: PSPLIT-7
func TestV2Split_CashierPanelReadsOnly(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("pharmacy"))
	m := marker()
	a, _, _ := pspTrio(t, s, m)
	cashier := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir "+m, Warehouse{ID: s.MainWarehouse})
	k := s.Page(t, s.Login(t, cashier.Email, cashier.Password), s.MainWarehouse)
	k.Goto("/products?q=" + m)
	pspRow(k, a.GetName()).Click()
	san_e2e.Expect(k.TestID("panel-title")).ToHaveText(a.GetName())
	san_e2e.Expect(k.TestID("panel-full")).ToBeVisible()
	san_e2e.Expect(k.TestID("panel-edit")).ToHaveCount(0)
	k.TestID("panel-more").Click()
	san_e2e.Expect(k.Role("menuitem", "Cetak barcode")).ToBeVisible()
	san_e2e.Expect(k.Role("menuitem", "Arsipkan")).ToHaveCount(0)
	k.Press("Escape")
	// Lainnya: no Pabrik for the till
	k.TestID("panel-tab-group-4").Click()
	san_e2e.Expect(k.TestID("panel-tabitem-picture")).ToBeVisible()
	san_e2e.Expect(k.TestID("panel-tabitem-makers")).ToHaveCount(0)
	k.Press("Escape")
	// the row "..." holds only Buka halaman penuh
	pspRow(k, a.GetName()).Role("button", "Aksi untuk "+a.GetName()).Click()
	san_e2e.Expect(k.Role("menuitem", "Buka halaman penuh")).ToBeVisible()
	san_e2e.Expect(k.Role("menuitem", "Ubah")).ToHaveCount(0)
	san_e2e.Expect(k.Role("menuitem", "Arsipkan")).ToHaveCount(0)
	k.Press("Escape")
	pspShot(k, "cashier-panel-1280")
}

// acceptance: PSPLIT-8
func TestV2Split_EditFromPanelComesBack(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("pharmacy"))
	m := marker()
	a, _, _ := pspTrio(t, s, m)

	p := s.OwnerPage(t)
	p.Goto("/products?q=" + m)
	pspRow(p, a.GetName()).Click()
	san_e2e.Expect(p.TestID("panel-title")).ToHaveText(a.GetName())
	p.TestID("panel-edit").Click()
	p.ExpectURL(`/products/` + a.GetId() + `/edit$`)
	renamed := a.GetName() + " Baru"
	p.CSS(`input[name="name"]`).Fill(renamed)
	p.Role("button", "Simpan").Last().Click()
	p.ExpectURL(`/products\?`)
	san_e2e.Expect(p.TestID("panel-title")).ToHaveText(renamed)
	san_e2e.Expect(pspRow(p, renamed)).ToBeVisible()
	pspExpectParam(t, p, "view", a.GetId())
	pspExpectParam(t, p, "q", m)

	// Cancel comes back the same way.
	p.TestID("panel-edit").Click()
	p.ExpectURL(`/products/` + a.GetId() + `/edit$`)
	p.Role("button", "Batal").Last().Click()
	p.ExpectURL(`/products\?`)
	san_e2e.Expect(p.TestID("panel-title")).ToHaveText(renamed)
}

// pspResize changes the page's viewport (the split closes below 1280).
func pspResize(t *testing.T, p *san_e2e.Page, w, h int) {
	t.Helper()
	if _, err := chromedp.Call(p.Context(), emulation.SetDeviceMetricsOverride, emulation.SetDeviceMetricsOverrideParams{
		Width: int64(w), Height: int64(h), DeviceScaleFactor: 1,
	}); err != nil {
		t.Fatalf("resize: %v", err)
	}
}
