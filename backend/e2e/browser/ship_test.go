package browser

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	posv1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// v2.0.0 ships frontend_v2 at "/" and the old screens at /lama, the emergency
// fallback config web.legacy_ui switches (docs/packaging.md). These shops are
// built as a release binary serves them (Shipped): v2's build at "/" and the
// old frontend's /lama build (base /lama/) behind /lama.

func on() *bool  { v := true; return &v }
func off() *bool { v := false; return &v }

// shipShot saves a screenshot once dialogs and toasts have settled.
func shipShot(p *san_e2e.Page, name string) {
	p.Evaluate(`new Promise(r => setTimeout(r, 700))`, nil)
	dir := filepath.Join("e2e-artifacts", "shots")
	_ = os.MkdirAll(dir, 0o755)
	p.Screenshot(filepath.Join(dir, name+".png"))
}

// isLama reports whether the page runs the old app (its bundle is under /lama/assets).
func isLama(p *san_e2e.Page) bool {
	var lama bool
	p.Evaluate(`[...document.scripts].some(s => (s.src || "").includes("/lama/assets/"))`, &lama)
	return lama
}

func pathname(p *san_e2e.Page) string {
	var path string
	p.Evaluate(`location.pathname`, &path)
	return path
}

// openLamaPos opens the old cashier under /lama and puts sku in the cart.
func openLamaPos(p *san_e2e.Page, sku, name string) {
	p.Goto("/lama/pos")
	p.Placeholder("/search (medicine|product)|cari/i").Fill(sku)
	p.Text(name).First().Click()
}

// The key left out of config.yaml (every v1.x shop): v2 is the app at "/",
// the old screens answer at /lama with their own sign-in, and a cashier can
// sell there end to end.
//
// acceptance: SHIP-7
func TestShip_V2AtRootLamaSignInAndSale(t *testing.T) {
	t.Parallel()
	s := NewShop(t, Shipped(nil))
	m := marker()
	sku, name := "SHIP-"+m, "Ship Item "+m
	prod := s.Product(t, sku, name, "pcs", 5000)
	s.Stock(t, prod, "SHIP-B-"+m, 10, 2000)

	// "/" signed out: frontend_v2's sign-in page.
	p := signedOutPage(t, s, Storage(map[string]string{"justmart_lang": "en"}))
	p.Goto("/")
	p.ExpectURL(`/login$`)
	if isLama(p) {
		t.Fatal(`"/" serves the old screens, want frontend_v2`)
	}
	san_e2e.Expect(p.Role("button", "/^(sign in|masuk)$/i")).ToBeVisible()
	shipShot(p, "ship-v2-login-1280")

	// /lama: the old sign-in, and signing in stays under /lama.
	p.Goto("/lama/login")
	if !isLama(p) {
		t.Fatal("/lama/login does not serve the old screens")
	}
	p.Label("/email/i").Fill(ownerEmail)
	p.Label("/password|kata sandi/i").Fill(ownerPassword)
	shipShot(p, "ship-lama-login-1280")
	p.Role("button", "/sign in|log ?in|masuk/i").Click()
	p.ExpectURL(`/lama/?$`)

	// A sale on the old cashier at /lama/pos.
	openLamaPos(p, sku, name)
	san_e2e.Expect(p.Text("/^1 items?$/")).ToBeVisible()
	paidInput(p).Fill("5000")
	shipShot(p, "ship-lama-pos-1280")
	p.Press("F8")
	receipt := p.Role("dialog", "")
	san_e2e.Expect(receipt).ToBeVisible()
	san_e2e.Expect(receipt.Text("/" + name + "/")).ToBeVisible()
	if path := pathname(p); path != "/lama/pos" {
		t.Fatalf("the sale left /lama: at %s", path)
	}
	line := saleLine(t, s, name, prod.GetId())
	if line.GetQty() != 1 || line.GetLineTotal() != 5000 {
		t.Fatalf("sale line qty %d total %d, want 1 / 5000", line.GetQty(), line.GetLineTotal())
	}

	// A hard reload of a deep link under /lama stays in the old app.
	p.Goto("/lama/orders")
	if !isLama(p) || pathname(p) != "/lama/orders" {
		t.Fatalf("/lama/orders reload: lama=%v at %s", isLama(p), pathname(p))
	}

	// The same session in v2 at "/": the login, the warehouse carry over.
	p.Goto("/pos")
	san_e2e.Expect(p.TestID("pos-search")).ToBeVisible()
	if isLama(p) {
		t.Fatal("/pos serves the old screens, want frontend_v2")
	}
	shipShot(p, "ship-v2-pos-1280")

	// Phone width: both sign-in pages and both cashiers.
	ph := signedOutPage(t, s, Phone(), Storage(map[string]string{"justmart_lang": "en"}))
	ph.Goto("/login")
	san_e2e.Expect(ph.Role("button", "/^(sign in|masuk)$/i")).ToBeVisible()
	shipShot(ph, "ship-v2-login-390")
	ph.Goto("/lama/login")
	san_e2e.Expect(ph.Label("/email/i")).ToBeVisible()
	shipShot(ph, "ship-lama-login-390")
	pp := s.OwnerPage(t, Phone(), Storage(map[string]string{"justmart_lang": "en"}))
	pp.Goto("/pos")
	san_e2e.Expect(pp.TestID("pos-search")).ToBeVisible()
	shipShot(pp, "ship-v2-pos-390")
	pp.Goto("/lama/pos")
	san_e2e.Expect(pp.Placeholder("/search (medicine|product)|cari/i")).ToBeVisible()
	shipShot(pp, "ship-lama-pos-390")
}

// web.legacy_ui: false turns the fallback off: every /lama URL lands on the
// v2 app at "/".
//
// acceptance: SHIP-8
func TestShip_LamaOffRedirects(t *testing.T) {
	t.Parallel()
	s := NewShop(t, Shipped(off()))
	p := s.OwnerPage(t)
	for _, u := range []string{"/lama", "/lama/", "/lama/pos", "/lama/inventory/batches"} {
		p.Goto(u)
		p.ExpectURL(`^[^?#]*://[^/]+/$`)
		if isLama(p) {
			t.Fatalf("%s still serves the old screens with legacy_ui off", u)
		}
	}
	// and explicitly on: served
	s2 := NewShop(t, Shipped(on()))
	p2 := s2.OwnerPage(t)
	p2.Goto("/lama/pos")
	if !isLama(p2) || pathname(p2) != "/lama/pos" {
		t.Fatalf("legacy_ui true: lama=%v at %s", isLama(p2), pathname(p2))
	}
}

// A cashier moves between the two apps mid-sale: the cart started in v2 is
// the cart the old cashier opens, and what was added there is in v2's cart
// when the cashier comes back; it is paid once, with every line.
//
// acceptance: SHIP-9
func TestShip_CartCrossesBothWays(t *testing.T) {
	t.Parallel()
	s := NewShop(t, Shipped(nil))
	m := marker()
	a := s.Product(t, "SHA-"+m, "Ship Apple "+m, "pcs", 4000)
	s.Stock(t, a, "SHA-B-"+m, 10, 1000)
	b := s.Product(t, "SHB-"+m, "Ship Bread "+m, "pcs", 6000)
	s.Stock(t, b, "SHB-B-"+m, 10, 1000)

	p := s.OwnerPage(t, Storage(map[string]string{"justmart_lang": "en"}))

	// v2: start a cart with A.
	p.Goto("/pos")
	search := p.TestID("pos-search")
	search.Fill(a.GetSku())
	san_e2e.Expect(p.TestID("result-" + a.GetSku() + "-pcs")).ToBeVisible()
	search.Press("Enter")
	san_e2e.Expect(p.TestID("line-" + a.GetSku())).ToBeVisible()
	var kept string
	p.Evaluate(`localStorage.getItem("justmart_pos_draft") || ""`, &kept)
	if kept == "" {
		t.Fatal("v2 did not keep the open cart's id")
	}

	// The old cashier at /lama opens the same cart, and adds B.
	p.Goto("/lama/pos")
	san_e2e.Expect(p.Text("/^1 items?$/")).ToBeVisible()
	san_e2e.Expect(p.Text(a.GetName()).Last()).ToBeVisible()
	p.Placeholder("/search (medicine|product)|cari/i").Fill(b.GetSku())
	p.Text(b.GetName()).First().Click()
	san_e2e.Expect(p.Text("/^2 items?$/")).ToBeVisible()

	// Back in v2: both lines, then paid once.
	p.Goto("/pos")
	san_e2e.Expect(p.TestID("line-" + a.GetSku())).ToBeVisible()
	san_e2e.Expect(p.TestID("line-" + b.GetSku())).ToBeVisible()
	san_e2e.Expect(p.TestID("total-total")).ToContainText("/" + rp(10000) + "/")
	p.TestID("pay-cash").Click()
	p.TestID("pos-paid").Fill("10000")
	p.Press("F8")
	san_e2e.Expect(p.TestID("pos-done")).ToBeVisible()

	got := rpc(s.As.Sales.GetSale(context.Background(), connect.NewRequest(&posv1.GetSaleRequest{Id: kept}))).Must(t, "GetSale").GetSale()
	if got.GetStatus() != posv1.SaleStatus_SALE_STATUS_COMPLETED || len(got.GetItems()) != 2 || got.GetTotal() != 10000 {
		t.Fatalf("the crossed cart: status %v, %d lines, total %d; want COMPLETED, 2 lines, 10000", got.GetStatus(), len(got.GetItems()), got.GetTotal())
	}
	done := rpc(s.As.Sales.ListSales(context.Background(), connect.NewRequest(&posv1.ListSalesRequest{
		Status: posv1.SaleStatus_SALE_STATUS_COMPLETED, Limit: 10,
	}))).Must(t, "ListSales")
	if len(done.GetSales()) != 1 {
		t.Fatalf("want exactly 1 completed sale, got %d", len(done.GetSales()))
	}
	for _, pr := range []*inventoryv1.Product{a, b} {
		if n := sellOnHand(t, s, pr); n != 9 {
			t.Fatalf("%s stock %d after selling 1 of 10, want 9", pr.GetName(), n)
		}
	}
}
