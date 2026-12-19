package browser

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/gen/inventory_iface/v1/inventoryifacev1connect"
)

// The restaurant's recipe screens, card R2: the menu item page (Resep tab,
// HPP and food cost tiles, Habis), the Bahan baku list (needs-action first,
// chips with counts) and an ingredient's page (Dipakai di), plus the till's
// "dari resep". Helpers carry the prefix rcp.

func rcpRecipes(s *Shop) inventoryifacev1connect.RecipeServiceClient {
	return inventoryifacev1connect.NewRecipeServiceClient(http.DefaultClient, s.URL+"/api", connect.WithInterceptors(bearer(s.Owner.Access)))
}

func rcpLine(t *testing.T, s *Shop, dish, part *inventoryv1.Product, qty int64) {
	t.Helper()
	rpc(rcpRecipes(s).AddRecipeLine(context.Background(), connect.NewRequest(&inventoryv1.AddRecipeLineRequest{
		ProductId: dish.GetId(), ComponentId: part.GetId(), QtyBase: qty,
	}))).Must(t, "AddRecipeLine")
}

// rcpKitchen seeds a dish whose recipe takes 200 g of rice (Rp 14/g) and one
// egg (Rp 2.100), with 3 kg of rice and 10 eggs in stock, then sells 12 of
// it: the eggs go minus 2 (decision 2: never refused).
func rcpKitchen(t *testing.T, s *Shop, m string) (dish, rice, egg, onion *inventoryv1.Product) {
	t.Helper()
	dish = s.Product(t, "MN"+m, "Nasi Goreng "+m, "porsi", 32000)
	rice = restoIngredient(t, s, "BR"+m, "Beras "+m, "g")
	egg = rpc(s.As.Products.CreateProduct(context.Background(), connect.NewRequest(&inventoryv1.CreateProductRequest{
		Sku: "TL" + m, Name: "Telur " + m, Unit: "butir", Kind: inventoryv1.ProductKind_PRODUCT_KIND_INGREDIENT,
		ExpiryDefault: inventoryv1.ExpiryDefault_EXPIRY_DEFAULT_NONE,
	}))).Must(t, "CreateProduct egg").GetProduct()
	onion = restoIngredient(t, s, "BW"+m, "Bawang "+m, "g")
	s.Stock(t, rice, "LR"+m, 3000, 14)
	s.Stock(t, egg, "LE"+m, 10, 2100)
	s.Stock(t, onion, "LB"+m, 600, 48)
	rcpLine(t, s, dish, rice, 200)
	rcpLine(t, s, dish, egg, 1)
	dashSell(t, s.As, dashLine{dish, 12})
	return dish, rice, egg, onion
}

// acceptance: RESTO-27
func TestV2Resto_MenuItemRecipePage(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	m := marker()
	dish, _, egg, onion := rcpKitchen(t, s, m)

	p := s.OwnerPage(t)
	p.Goto("/products/" + dish.GetId())
	san_e2e.Expect(p.Role("heading", dish.GetName()).First()).ToBeVisible()
	tiles := p.TestID("menu-tiles")
	san_e2e.Expect(tiles).ToContainText("/Rp.?4\\.900/")               // 200 g × 14 + 2.100
	san_e2e.Expect(tiles).ToContainText("15,3%")                       // 4.900 / 32.000
	san_e2e.Expect(tiles).ToContainText("12")                          // sold in 30 days
	san_e2e.Expect(p.Text("stok \u22122 butir").First()).ToBeVisible() // minus, not refused
	san_e2e.Expect(p.TestID("recipe-foot")).ToContainText("/Rp.?4\\.900/")
	restoShot(p, "resto-menu-item-1280")

	// A line added from the page draws from the next sale.
	p.TestID("recipe-add").Click()
	dlg := p.Role("dialog", "Tambah bahan ke resep")
	san_e2e.Expect(dlg).ToBeVisible()
	dlg.TestID("recipe-ingredient").Fill("Bawang " + m)
	dlg.Text(onion.GetName()).First().Click()
	dlg.CSS(`input[name="qty"]`).Fill("15")
	dlg.Role("button", "Simpan").Click()
	san_e2e.Expect(p.Text("Bahan ditambahkan ke resep").First()).ToBeVisible()
	san_e2e.Expect(p.TestID("recipe-count")).ToContainText("3 bahan")
	san_e2e.Expect(p.TestID("menu-tiles")).ToContainText("/Rp.?5\\.620/") // + 15 g × 48

	// Tandai habis: the till refuses it until it is available again.
	p.Role("button", "Tandai habis").First().Click()
	san_e2e.Expect(p.TestID("menu-status")).ToContainText("Habis")
	restoShot(p, "resto-menu-item-soldout-1280")

	ph := s.OwnerPage(t, Phone())
	ph.Goto("/products/" + dish.GetId())
	san_e2e.Expect(ph.Text(egg.GetName()).First()).ToBeVisible()
	NoSideScroll(t, ph)
	restoShot(ph, "resto-menu-item-390")
	ph.Goto("/products/" + dish.GetId() + "?tab=availability")
	san_e2e.Expect(ph.TestID("menu-soldout")).ToBeVisible()
	NoSideScroll(t, ph)
	restoShot(ph, "resto-menu-availability-390")
}

// acceptance: RESTO-28
func TestV2Resto_IngredientsNeedsActionFirst(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	m := marker()
	dish, rice, egg, onion := rcpKitchen(t, s, m)
	rpc(rcpRecipes(s).SetMinStock(context.Background(), connect.NewRequest(&inventoryv1.SetMinStockRequest{
		ProductId: onion.GetId(), MinStock: 2000,
	}))).Must(t, "SetMinStock")

	p := s.OwnerPage(t)
	p.Goto("/ingredients")
	san_e2e.Expect(p.Text(egg.GetName()).First()).ToBeVisible()
	// Minus first, then at/below its minimum, then the rest.
	var order []string
	p.Evaluate(`[...document.querySelectorAll("tbody tr")].map((r) => r.textContent)`, &order)
	if len(order) < 3 || !strings.Contains(order[0], egg.GetName()) || !strings.Contains(order[1], onion.GetName()) || !strings.Contains(order[2], rice.GetName()) {
		t.Fatalf("Bahan baku order: %v", order)
	}
	san_e2e.Expect(p.Text("\u22122 butir").First()).ToBeVisible()
	san_e2e.Expect(p.Text("0,6 kg").First()).ToBeVisible() // onion in its pack unit
	san_e2e.Expect(p.Text("Hampir habis").First()).ToBeVisible()
	restoShot(p, "resto-ingredients-list-1280")

	p.Role("radio", "/Minus/").First().Click()
	san_e2e.Expect(p.Text(onion.GetName())).ToHaveCount(0)
	san_e2e.Expect(p.Text(egg.GetName()).First()).ToBeVisible()

	// One ingredient: the menu items that use it, with the amount.
	p.Goto("/ingredients/" + egg.GetId())
	san_e2e.Expect(p.Role("heading", egg.GetName()).First()).ToBeVisible()
	san_e2e.Expect(p.Text(dish.GetName()).First()).ToBeVisible()
	san_e2e.Expect(p.Text("1 butir").First()).ToBeVisible()
	san_e2e.Expect(p.TestID("ingredient-tiles")).ToContainText("/Rp.?2\\.100/")
	restoShot(p, "resto-ingredient-1280")

	ph := s.OwnerPage(t, Phone())
	ph.Goto("/ingredients")
	san_e2e.Expect(ph.Text(egg.GetName()).First()).ToBeVisible()
	NoSideScroll(t, ph)
	restoShot(ph, "resto-ingredients-list-390")
	ph.Goto("/ingredients/" + rice.GetId())
	san_e2e.Expect(ph.Text(dish.GetName()).First()).ToBeVisible()
	NoSideScroll(t, ph)
	restoShot(ph, "resto-ingredient-390")
}

// acceptance: RESTO-29
func TestV2Resto_TillSellsARecipeItemWithoutOwnStock(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	m := marker()
	dish, _, _, _ := rcpKitchen(t, s, m)
	cashier := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir "+m, Warehouse{ID: s.MainWarehouse})

	p := s.Page(t, s.Login(t, cashier.Email, cashier.Password), s.MainWarehouse)
	p.Goto("/pos")
	p.TestID("pos-search").Fill(m)
	// The Kasir resto (card R5): the dish is a tile that sells though it
	// keeps no stock of its own; its eggs are minus 2, so it warns "Bahan
	// kurang" and still sells (decision 2).
	row := p.TestID("tile-" + dish.GetSku())
	san_e2e.Expect(row).ToBeVisible()
	san_e2e.Expect(row).ToHaveAttr("data-state", "short")
	san_e2e.Expect(p.TestID("tile-badge-" + dish.GetSku())).ToContainText("Bahan kurang")
	row.Click()
	san_e2e.Expect(p.TestID("line-" + dish.GetSku())).ToBeVisible()
	restoShot(p, "resto-pos-recipe-1280")
}
