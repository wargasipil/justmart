package browser

import (
	"context"
	"fmt"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	posv1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// The till of a shop with more products than it loads up front (CATALOG_LIMIT,
// 1000): a scan or a search beyond them asks the server (prefix big).

// bigCatalog imports n products "Produk 0001".."Produk n" (SKU BIG-0001..),
// each sold per tablet and per box of 10, so the till's first page (by name)
// ends at Produk 1000.
func bigCatalog(t *testing.T, s *Shop, n int) {
	t.Helper()
	rows := make([]*inventoryv1.CreateProductRequest, 0, n)
	for i := 1; i <= n; i++ {
		rows = append(rows, &inventoryv1.CreateProductRequest{
			Sku: fmt.Sprintf("BIG-%04d", i), Name: fmt.Sprintf("Produk %04d", i), Unit: "tablet", UnitPrice: 1000,
			Units: []*inventoryv1.ProductUnitInput{Unit("box", 10, 9000)},
		})
	}
	r := rpc(s.As.Products.ImportProducts(context.Background(), connect.NewRequest(&inventoryv1.ImportProductsRequest{Products: rows}))).
		Must(t, "ImportProducts")
	if int(r.GetCreated()) != n {
		t.Fatalf("imported %d of %d products (errored %d)", r.GetCreated(), n, r.GetErrored())
	}
}

func bigProduct(t *testing.T, s *Shop, sku string) *inventoryv1.Product {
	t.Helper()
	r := rpc(s.As.Products.ListProducts(context.Background(), connect.NewRequest(&inventoryv1.ListProductsRequest{Query: sku, Limit: 1}))).
		Must(t, "ListProducts")
	if len(r.GetProducts()) == 0 || r.GetProducts()[0].GetSku() != sku {
		t.Fatalf("no product %s", sku)
	}
	return r.GetProducts()[0]
}

// acceptance: POS-27
func TestV2Pos_FindsAndSellsProductsBeyondTheFirstThousand(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	bigCatalog(t, s, 1600)
	far := bigProduct(t, s, "BIG-1500")
	s.Stock(t, far, "L1500", 30, 600)

	// Desktop: the scanner's burst (SKU + Enter) finds #1500 on the server.
	p := s.OwnerPage(t)
	p.Goto("/pos")
	search := p.TestID("pos-search")
	san_e2e.Expect(search).ToBeVisible()
	search.Fill("BIG-1500")
	search.Press("Enter")
	san_e2e.Expect(p.TestID("line-BIG-1500")).ToBeVisible()
	san_e2e.Expect(p.TestID("line-BIG-1500")).ToContainText("Produk 1500")
	time.Sleep(500 * time.Millisecond)
	stinShot(p, "pos-beyond-1000-scan-1280")

	// A real miss still says nothing matched, and Enter adds nothing.
	search.Fill("BIG-9999")
	san_e2e.Expect(p.TestID("pos-no-match")).ToBeVisible()
	search.Press("Enter")
	san_e2e.Expect(p.TestID("line-BIG-1500")).ToHaveCount(1)

	// A typed name beyond the loaded list: the server's matches join the list,
	// each unit a row; the box is sold like any loaded product.
	search.Fill("Produk 1500")
	san_e2e.Expect(p.TestID("result-BIG-1500-box")).ToBeVisible()
	san_e2e.Expect(p.TestID("result-BIG-1500-box")).ToContainText("3")
	p.TestID("result-BIG-1500-box").Click()
	san_e2e.Expect(p.TestID("line-BIG-1500")).ToHaveCount(2)
	san_e2e.Expect(p.TestID("total-total")).ToContainText("/" + rp(10000) + "/")

	p.TestID("pay-cash").Click()
	p.TestID("pos-paid").Fill("10000")
	p.Press("F8")
	san_e2e.Expect(p.TestID("pos-done")).ToBeVisible()
	sales := rpc(s.As.Sales.ListSales(context.Background(), connect.NewRequest(&posv1.ListSalesRequest{
		Status: posv1.SaleStatus_SALE_STATUS_COMPLETED, Limit: 10,
	}))).Must(t, "ListSales")
	if len(sales.GetSales()) != 1 || sales.GetSales()[0].GetTotal() != 10000 {
		t.Fatalf("want one completed sale of 10000, got %d sales", len(sales.GetSales()))
	}
	if got := sellOnHand(t, s, far); got != 19 {
		t.Fatalf("Produk 1500 stock %d after selling a tablet and a box of 10 from 30, want 19", got)
	}

	// Phone: the same scan, the cart bar counts it.
	ph := s.OwnerPage(t, Phone())
	ph.Goto("/pos")
	ps := ph.TestID("pos-search")
	san_e2e.Expect(ps).ToBeVisible()
	ps.Fill("big-1500")
	ps.Press("Enter")
	san_e2e.Expect(ph.TestID("pos-cart-bar")).ToContainText("/" + rp(1000) + "/")
	NoSideScroll(t, ph)
	time.Sleep(500 * time.Millisecond)
	stinShot(ph, "pos-beyond-1000-scan-390")
	ph.TestID("pos-cart-bar").Click()
	san_e2e.Expect(ph.TestID("line-BIG-1500")).ToBeVisible()
	time.Sleep(700 * time.Millisecond)
	stinShot(ph, "pos-beyond-1000-cart-390")
}
