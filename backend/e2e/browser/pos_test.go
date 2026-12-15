package browser

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	posv1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// POS checkout and grosir (wholesale) flows, ported from
// frontend/tests/e2e/pos-checkout.spec.ts and grosir.spec.ts. The pricing
// arithmetic is pinned by the Go unit tests; these prove what the browser owns:
// search → cart → F8 → receipt → order history, and the cart's grosir badges.

// openPosWith opens /pos, finds the product by SKU and adds it to the cart.
func openPosWith(t *testing.T, p *san_e2e.Page, sku, name string) {
	t.Helper()
	p.Goto("/pos")
	// The placeholder follows the shop mode: "Search product" / "Search medicine".
	p.Placeholder("/search (medicine|product)|cari/i").Fill(sku)
	p.Text(name).First().Click()
}

// paidInput is the CASH "Paid" amount field of the payment panel (the input in
// the row labelled Paid).
func paidInput(p *san_e2e.Page) san_e2e.Locator {
	return p.CSS("div:has(> p):has(input)").Filter("/^(Paid|Bayar)$/").Role("textbox", "")
}

// cartLine is the POS cart row of the first line, reached from its qty input.
// Badge assertions must be scoped here: the search list shows its own
// "Wholesale" hint for the same product.
func cartLine(p *san_e2e.Page) san_e2e.Locator {
	return p.CSS(`div:has(> input[aria-label="line quantity"])`).First()
}

// setCartQty types the first line's qty and leaves the field.
func setCartQty(p *san_e2e.Page, qty string) {
	in := p.Role("textbox", "line quantity").First()
	in.Fill(qty)
	in.Press("Tab")
}

// saleLine is the newest sale line of productID, from ListSales by name.
func saleLine(t *testing.T, s *Shop, name, productID string) *posv1.SaleItem {
	t.Helper()
	r := rpc(s.As.Sales.ListSales(context.Background(),
		connect.NewRequest(&posv1.ListSalesRequest{Query: name, Limit: 5}))).Must(t, "ListSales")
	for _, sale := range r.GetSales() {
		for _, it := range sale.GetItems() {
			if it.GetProductId() == productID {
				return it
			}
		}
	}
	t.Fatalf("no sale line of %s in ListSales(%q)", productID, name)
	return nil
}

// openOrder finds the order by product name on /orders and opens its detail.
func openOrder(p *san_e2e.Page, name string) san_e2e.Locator {
	p.Goto("/orders")
	p.Placeholder("/Search|Cari/i").First().Fill(name)
	row := p.Role("row", "").Filter(name)
	san_e2e.Expect(row).ToBeVisible()
	return row
}

// acceptance: POS-3
func TestPos_CheckoutReceiptStockAndHistory(t *testing.T) {
	t.Parallel()
	s := NewShop(t)
	m := marker()
	sku, name := "POS-CK-"+m, "POS Checkout Med "+m
	prod := s.Product(t, sku, name, "tab", 5000)
	s.Stock(t, prod, "POS-CK-B-"+m, 10, 2000)

	p := s.OwnerPage(t)
	openPosWith(t, p, sku, name)

	// The cart holds one line with qty 1.
	san_e2e.Expect(p.Text("/^1 items?$/")).ToBeVisible()
	san_e2e.Expect(p.Text(name).Last()).ToBeVisible()

	// CASH needs paid >= total before F8 completes the sale.
	paidInput(p).Fill("5000")
	p.Press("F8")
	receipt := p.Role("dialog", "")
	san_e2e.Expect(receipt).ToBeVisible()
	san_e2e.Expect(receipt.Text("/Receipt|Struk/i")).ToBeVisible()
	san_e2e.Expect(receipt.Text("/" + name + "/")).ToBeVisible()

	// Stock went down by one.
	got := rpc(s.As.Products.GetProduct(context.Background(),
		connect.NewRequest(&inventoryv1.GetProductRequest{Id: prod.GetId()}))).Must(t, "GetProduct")
	if rs := got.GetProduct().GetReadyStock(); rs != 9 {
		t.Fatalf("ready stock after one sale = %d, want 9", rs)
	}
	// The line keeps the price it was sold at.
	line := saleLine(t, s, name, prod.GetId())
	if line.GetUnitPriceSnapshot() != 5000 || line.GetQty() != 1 || line.GetLineTotal() != 5000 {
		t.Fatalf("sale line = price %d qty %d total %d, want 5000 1 5000",
			line.GetUnitPriceSnapshot(), line.GetQty(), line.GetLineTotal())
	}

	// Order history shows it with its total; its detail shows the line.
	row := openOrder(p, name)
	san_e2e.Expect(row.Text("/5[.,]000/")).ToBeVisible()
	row.Click()
	p.ExpectURL(`/orders/[0-9a-f-]{36}$`)
	san_e2e.Expect(p.Text(name).First()).ToBeVisible()
	san_e2e.Expect(p.Text("/5[.,]000/").First()).ToBeVisible()
}

// grosirShop seeds a product at 10.000/pcs with 500 in stock and a rung of
// 12 or more at 8.500.
func grosirShop(t *testing.T) (*Shop, *inventoryv1.Product) {
	t.Helper()
	s := NewShop(t)
	m := marker()
	prod := s.Product(t, "GROSIR-"+m, "Grosir Item "+m, "pcs", 10000)
	s.Stock(t, prod, "GROSIR-B-"+m, 500, 4000)
	s.GrosirTier(t, prod, 12, 8500)
	return s, prod
}

// acceptance: POS-5
func TestPos_GrosirAppliesSuppressesPromoAndReverts(t *testing.T) {
	t.Parallel()
	s, prod := grosirShop(t)
	// A live 10% automatic discount, so the Promo badge shows at qty 1.
	s.PercentDiscount(t, prod, 1000)

	p := s.OwnerPage(t)
	p.Goto("/pos")
	p.Placeholder("/search (medicine|product)|cari/i").Fill(prod.GetSku())
	// The search row hints the ladder before anything is in the cart.
	san_e2e.Expect(p.Text(`/≥\s*12/`).First()).ToBeVisible()
	p.Text(prod.GetName()).First().Click()

	// qty 1: normal price, Promo, no Wholesale badge on the cart line.
	c := cartLine(p)
	san_e2e.Expect(c.Text("Promo")).ToBeVisible()
	san_e2e.Expect(c.Text("/^(Grosir|Wholesale)$/")).ToHaveCount(0)

	// qty 12 crosses the rung.
	setCartQty(p, "12")
	san_e2e.Expect(c.Text("/^(Grosir|Wholesale)$/").First()).ToBeVisible()
	san_e2e.Expect(c.Text("Promo")).ToHaveCount(0)              // grosir suppresses it
	san_e2e.Expect(c.Text("/10[.,]000/").First()).ToBeVisible() // struck-through list price
	san_e2e.Expect(c.Text("/8[.,]500/").First()).ToBeVisible()
	san_e2e.Expect(c.Text("/102[.,]000/").First()).ToBeVisible() // 12 x 8.500

	// Back below the rung restores the normal price.
	setCartQty(p, "5")
	san_e2e.Expect(c.Text("/^(Grosir|Wholesale)$/")).ToHaveCount(0)
	san_e2e.Expect(c.Text("Promo")).ToBeVisible()
}

// acceptance: POS-7
func TestPos_GrosirPriceKeptThroughReceiptAndHistory(t *testing.T) {
	t.Parallel()
	s, prod := grosirShop(t)

	p := s.OwnerPage(t)
	openPosWith(t, p, prod.GetSku(), prod.GetName())
	setCartQty(p, "12")
	san_e2e.Expect(cartLine(p).Text("/102[.,]000/").First()).ToBeVisible()

	paidInput(p).Fill("102000")
	p.Press("F8")
	receipt := p.Role("dialog", "")
	san_e2e.Expect(receipt).ToBeVisible()
	san_e2e.Expect(receipt.Text("/102[.,]000/").First()).ToBeVisible()

	// The stored line carries the whole pricing story.
	line := saleLine(t, s, prod.GetName(), prod.GetId())
	if line.GetUnitPriceSnapshot() != 8500 || line.GetListPriceSnapshot() != 10000 || line.GetTierMinQty() != 12 {
		t.Fatalf("sale line = price %d list %d tier %d, want 8500 10000 12",
			line.GetUnitPriceSnapshot(), line.GetListPriceSnapshot(), line.GetTierMinQty())
	}

	// Order history shows the grosir price, not the list price.
	openOrder(p, prod.GetName()).Click()
	p.ExpectURL(`/orders/[0-9a-f-]{36}$`)
	san_e2e.Expect(p.Text("/8[.,]500/").First()).ToBeVisible()
	san_e2e.Expect(p.Text("/102[.,]000/").First()).ToBeVisible()
	san_e2e.Expect(p.Text("/^(Grosir|Wholesale)$/").First()).ToBeVisible()
	san_e2e.Expect(p.Text(`/≥\s*12/`).First()).ToBeVisible()
}
