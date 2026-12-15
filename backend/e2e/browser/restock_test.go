package browser

import (
	"strings"
	"testing"

	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
)

// Restock (purchase order) flows, ported from frontend/tests/e2e/restock.spec.ts
// and restock-warehouse-select.spec.ts. The supplier and product names on the
// detail page are resolved client-side (GetPurchaseOrder returns ids only), so
// only a browser test can prove them.

// restockShop seeds a product sold per tablet with strip (×10) and box (×100)
// units, and a supplier.
func restockShop(t *testing.T) (*Shop, string) {
	t.Helper()
	s := NewShop(t)
	m := marker()
	s.Product(t, "RS-"+m, "Restock Med "+m, "tablet", 700, Unit("strip", 10, 6500), Unit("box", 100, 60000))
	s.Supplier(t, "RS"+m, "Restock Supplier "+m)
	return s, m
}

// newRestockInBox fills /purchasing/new with 5 box of the seeded product at
// 300 000 per box from the seeded supplier and creates it. Returns the order id.
func newRestockInBox(t *testing.T, p *san_e2e.Page, m string) string {
	t.Helper()
	p.Goto("/purchasing/new")

	// Supplier: an async SearchableSelect (input role combobox).
	p.Placeholder("Select supplier").Fill("Restock Supplier " + m)
	p.Role("option", "/Restock Supplier "+m+"/").Click()

	// Product line: checked in the picker dialog, which seeds the line's units
	// and defaults the unit to the base one (tablet).
	p.Role("button", "/^Add (product|medicine)$/").Click()
	dialog := p.Role("dialog", "")
	san_e2e.Expect(dialog).ToBeVisible()
	dialog.Placeholder("/Search by name or SKU/i").Fill("Restock Med " + m)
	dialog.Role("row", "").Filter("Restock Med " + m).Click()
	dialog.Role("button", "Done").Click()
	san_e2e.Expect(dialog).ToBeHidden()

	// Switch the line to "box": the row's first select button is the unit (the
	// second is the line-discount mode).
	table := p.Role("table", "")
	table.CSS(`button[role="combobox"]`).First().Click()
	p.Role("option", "box").Click()

	// Qty 5 box @ 300 000 per box. The row's inputs are textboxes, addressed by
	// cell: [0] product [1] unit [2] qty [3] cost [4] discount ...
	cells := table.Role("row", "").Nth(1).Role("cell", "")
	cells.Nth(2).Role("textbox", "").Fill("5")
	cells.Nth(3).Role("textbox", "").Fill("300000")

	p.Role("button", "Create").Click()
	p.ExpectURL(`/purchasing/[0-9a-f-]{36}$`)
	return p.URL()[strings.LastIndex(p.URL(), "/")+1:]
}

// acceptance: RESTOCK-1
func TestRestock_CreateInBoxShowsSupplierAndProduct(t *testing.T) {
	t.Parallel()
	s, m := restockShop(t)
	p := s.OwnerPage(t)
	newRestockInBox(t, p, m)

	// Detail: supplier name + product, ordered qty unit-aware (500 base ÷ 100 =
	// "5 box", shown in the Ordered and Received cells).
	san_e2e.Expect(p.Text("/Restock Supplier " + m + "/")).ToBeVisible()
	san_e2e.Expect(p.Text("/Restock Med " + m + "/")).ToBeVisible()
	san_e2e.Expect(p.Text("/5 box/").First()).ToBeVisible()

	// List: the Supplier cell resolves to "code · name", never a raw id.
	p.Goto("/purchasing/all")
	p.Placeholder("/Search PO/i").Fill("Restock Supplier " + m)
	san_e2e.Expect(p.Role("cell", "").Filter("RS" + m + " · Restock Supplier " + m)).ToBeVisible()
}

// acceptance: RESTOCK-2
func TestRestock_SendAndReceiveLandsOnReceived(t *testing.T) {
	t.Parallel()
	s, m := restockShop(t)
	p := s.OwnerPage(t)
	newRestockInBox(t, p, m)

	p.Role("button", "Send").Click()
	san_e2e.Expect(p.Text("Sent")).ToBeVisible()

	p.Role("button", "Receive").Click()
	dialog := p.Role("dialog", "")
	san_e2e.Expect(dialog).ToBeVisible()
	// Receive row cells: [0] product [1] qty [2] batch # [3] expiry. The unit
	// cost comes from the order line, so there is no cost cell.
	cells := dialog.Role("table", "").Role("row", "").Nth(1).Role("cell", "")
	cells.Nth(2).Role("textbox", "").Fill("RS-B1-" + m)
	// <ExpiryInput> reads the pack, day first: 31/12/2099. Tab leaves the field
	// so it commits (a blur), as the Playwright spec does.
	expiry := cells.Nth(3).Role("textbox", "")
	expiry.Fill("31/12/2099")
	expiry.Press("Tab")

	dialog.Role("button", "Receive").Click()
	san_e2e.Expect(dialog).ToBeHidden()
	// 5 box ordered, 5 box received: the status badge (above the table, whose
	// column header also reads "Received") flips to Received.
	san_e2e.Expect(p.Text("Received").First()).ToBeVisible()
}

// acceptance: RESTOCK-3
func TestRestock_AdminWithTwoWarehousesSeesWarehouseSelect(t *testing.T) {
	t.Parallel()
	s := NewShop(t)
	m := marker()
	a := s.Warehouse(t, "RA"+m, "Restock A "+m)
	b := s.Warehouse(t, "RB"+m, "Restock B "+m)
	// With one warehouse the TopBar shows a read-only chip, hence two.
	admin := s.User(t, authv1.Role_ROLE_PHARMACIST, "RS3 Admin "+m, a, b)

	p := s.Page(t, s.Login(t, admin.Email, admin.Password), a.ID)
	p.Goto("/purchasing/new")
	p.ExpectURL(`/purchasing/new$`)

	// The TopBar select is a button labelled "<code> · <name>" of the active warehouse.
	sel := p.Role("button", "/^"+a.Code+" · /")
	san_e2e.Expect(sel).ToBeVisible()
	if w := sel.BoundingBox().Width; w <= 0 {
		t.Fatalf("the warehouse select has width %v", w)
	}
}

// The login form itself (every other test signs in over the API): the owner
// signs in and lands on the dashboard. Not an acceptance row; it keeps the
// harness honest about the real sign-in path.
func TestLoginForm(t *testing.T) {
	t.Parallel()
	s := NewShop(t)
	p := san_e2e.NewPage(t, san_e2e.PageOptions{
		BaseURL:            s.URL,
		LocalStorage:       map[string]string{"justmart_lang": "en"},
		FailOnConsoleError: true,
		AllowConsole:       allowConsole,
	})
	p.Goto("/login")
	p.Label("/email/i").Fill(ownerEmail)
	p.Label("/password/i").Fill(ownerPassword)
	p.Role("button", "/sign in|log ?in/i").Click()
	p.ExpectURL(`/$`)
	var tok string
	p.Evaluate(`localStorage.getItem("justmart_access_token") || ""`, &tok)
	if tok == "" {
		t.Fatal("no access token after signing in through the form")
	}
}
