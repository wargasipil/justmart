package browser

import (
	"context"
	"strings"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	posv1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// The restaurant pack, card R1: its menu, Menu vs Bahan baku (product kinds),
// the till that never sells an ingredient, and the Pelayan / Dapur roles.
// Helpers carry the prefix resto.

// restoIngredient creates a bahan baku (kind INGREDIENT) with its pack unit.
func restoIngredient(t *testing.T, s *Shop, sku, name, base string) *inventoryv1.Product {
	t.Helper()
	r := rpc(s.As.Products.CreateProduct(context.Background(), connect.NewRequest(&inventoryv1.CreateProductRequest{
		Sku: sku, Name: name, Unit: base, Kind: inventoryv1.ProductKind_PRODUCT_KIND_INGREDIENT,
		ExpiryDefault: inventoryv1.ExpiryDefault_EXPIRY_DEFAULT_NONE,
		Units:         []*inventoryv1.ProductUnitInput{{Name: "kg", Factor: 1000, Purchasable: true, Active: true, SortOrder: 1}},
	}))).Must(t, "CreateProduct ingredient")
	return r.GetProduct()
}

// restoMenuText lists the sidebar's (or the phone drawer's) visible labels.
func restoMenuText(p *san_e2e.Page) string {
	var out string
	p.Evaluate(`[...document.querySelectorAll("nav a, nav button")].map((e) => e.textContent.trim()).filter(Boolean).join("|")`, &out)
	return out
}

// acceptance: RESTO-7
func TestV2Resto_OwnerMenuAndCatalogs(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	m := marker()
	dish := s.Product(t, "MN"+m, "Nasi Goreng "+m, "porsi", 32000)
	egg := restoIngredient(t, s, "BB"+m, "Telur Ayam "+m, "butir")

	p := s.OwnerPage(t)
	p.Goto("/")
	san_e2e.Expect(p.Text("Bahan baku").First()).ToBeVisible()
	menu := restoMenuText(p)
	for _, want := range []string{"Dasbor", "Kasir", "Meja", "Pesanan", "Menu", "Bahan baku", "Inventori", "Pembelian", "Pelanggan", "Analitik", "Laporan", "Kas & bank", "Pengguna", "Pengaturan"} {
		if !strings.Contains(menu, want) {
			t.Errorf("sidebar lacks %q: %s", want, menu)
		}
	}
	for _, not := range []string{"Resep", "Obat", "Dapur"} {
		if strings.Contains(menu, not) {
			t.Errorf("the owner's sidebar shows %q: %s", not, menu)
		}
	}
	restoShot(p, "resto-dashboard-1280")

	// Menu lists what is sold, never an ingredient.
	p.Goto("/products")
	san_e2e.Expect(p.Role("heading", "Menu").First()).ToBeVisible()
	san_e2e.Expect(p.Text(dish.GetName()).First()).ToBeVisible()
	san_e2e.Expect(p.Text(egg.GetName())).ToHaveCount(0)
	restoShot(p, "resto-menu-1280")

	// Bahan baku lists only the ingredients, with its own words.
	p.Goto("/ingredients")
	san_e2e.Expect(p.Role("heading", "Bahan baku").First()).ToBeVisible()
	san_e2e.Expect(p.Text(egg.GetName()).First()).ToBeVisible()
	san_e2e.Expect(p.Text(dish.GetName())).ToHaveCount(0)
	san_e2e.Expect(p.Role("radio", "/Semua/").First()).ToContainText("1") // the Semua chip counts it
	restoShot(p, "resto-ingredients-1280")

	// Another pack's URLs are not here; only the restaurant pack was downloaded.
	packNotFound(p, "/prescriptions")
	js := packScripts(t, p)
	if !strings.Contains(js, "restaurantPack") || strings.Contains(js, "pharmacyPack") || strings.Contains(js, "retailPack") {
		t.Fatalf("scripts downloaded in a restaurant: %s", js)
	}

	ph := s.OwnerPage(t, Phone())
	ph.Goto("/")
	san_e2e.Expect(ph.TestID("top-title")).ToBeVisible()
	restoShot(ph, "resto-dashboard-390")
	ph.Goto("/ingredients")
	san_e2e.Expect(ph.Text(egg.GetName()).First()).ToBeVisible()
	NoSideScroll(t, ph)
	restoShot(ph, "resto-ingredients-390")
	ph.Goto("/products")
	san_e2e.Expect(ph.Text(dish.GetName()).First()).ToBeVisible()
	NoSideScroll(t, ph)
	restoShot(ph, "resto-menu-390")
}

// acceptance: RESTO-8
func TestV2Resto_AddIngredientFromBahanBaku(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	m := marker()
	p := s.OwnerPage(t)
	p.Goto("/ingredients")
	san_e2e.Expect(p.Text("Belum ada bahan baku").First()).ToBeVisible()
	p.Role("button", "Tambah bahan").First().Click()
	san_e2e.Expect(p.Role("heading", "Tambah bahan").First()).ToBeVisible()
	san_e2e.Expect(p.Text("Bahan baku").First()).ToBeVisible() // the back link names the list
	p.CSS(`input[name="name"]`).Fill("Gula Aren " + m)
	p.CSS(`input[name="sku"]`).Fill("GA" + m)
	p.CSS(`input[name="unit"]`).Fill("ml")
	restoShot(p, "resto-ingredient-form-1280")
	// No sell price: an ingredient is never sold.
	p.Role("button", "Simpan").Last().Click()
	san_e2e.Expect(p.Text("Gula Aren " + m).First()).ToBeVisible()

	r := rpc(s.As.Products.ListProducts(context.Background(), connect.NewRequest(&inventoryv1.ListProductsRequest{
		Query: "GA" + m, Kind: inventoryv1.ProductKind_PRODUCT_KIND_INGREDIENT,
	}))).Must(t, "ListProducts")
	if len(r.GetProducts()) != 1 {
		t.Fatalf("the saved product is not an ingredient: %v", r.GetProducts())
	}
	p.Goto("/ingredients")
	san_e2e.Expect(p.Text("Gula Aren " + m).First()).ToBeVisible()

	ph := s.OwnerPage(t, Phone())
	ph.Goto("/products/new?kind=ingredient")
	san_e2e.Expect(ph.CSS(`input[name="name"]`)).ToBeVisible()
	NoSideScroll(t, ph)
	restoShot(ph, "resto-ingredient-form-390")
}

// acceptance: RESTO-11
func TestV2Resto_TillNeverOffersAnIngredient(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	m := marker()
	dish := s.Product(t, "MN"+m, "Kopi Susu "+m, "gelas", 22000)
	s.Stock(t, dish, "LD"+m, 20, 9000)
	milk := restoIngredient(t, s, "BB"+m, "Susu Kopi "+m, "ml")
	s.Stock(t, milk, "LM"+m, 5000, 19)

	p := s.OwnerPage(t)
	p.Goto("/pos")
	p.TestID("pos-search").Fill(m)
	san_e2e.Expect(p.TestID("tile-" + dish.GetSku())).ToBeVisible()
	san_e2e.Expect(p.Text(milk.GetName())).ToHaveCount(0)

	// The server refuses it too, whoever asks.
	ctx := context.Background()
	sale := rpc(s.As.Sales.StartSale(ctx, connect.NewRequest(&posv1.StartSaleRequest{}))).Must(t, "StartSale")
	_, err := s.As.Sales.AddItem(ctx, connect.NewRequest(&posv1.AddItemRequest{SaleId: sale.GetSale().GetId(), ProductId: milk.GetId(), Qty: 1}))
	if connect.CodeOf(err) != connect.CodeFailedPrecondition || !strings.Contains(err.Error(), "sale.product_not_sellable") {
		t.Fatalf("AddItem of an ingredient: %v, want FailedPrecondition sale.product_not_sellable", err)
	}
}

// acceptance: RESTO-10
func TestV2Resto_WaiterAndKitchenGetTheirOwnScreen(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	main := Warehouse{ID: s.MainWarehouse}
	waiter := s.User(t, authv1.Role_ROLE_WAITER, "Andi Pelayan", main)
	cook := s.User(t, authv1.Role_ROLE_KITCHEN, "Sari Dapur", main)

	// Pengguna names both roles.
	owner := s.OwnerPage(t)
	owner.Goto("/users")
	san_e2e.Expect(owner.Text("Pelayan").First()).ToBeVisible()
	san_e2e.Expect(owner.Text("Dapur").First()).ToBeVisible()
	restoShot(owner, "resto-users-1280")

	for _, c := range []struct {
		u                   User
		home, title, screen string
		other, shot         string
	}{
		// Meja is the Pelayan's work screen (card R7), the kitchen screen
		// the Dapur's (card R8).
		{waiter, "/tables", "Meja", "meja", "/kitchen", "resto-waiter"},
		{cook, "/kitchen", "Layar dapur", "kds", "/tables", "resto-kitchen"},
	} {
		tok := s.Login(t, c.u.Email, c.u.Password)
		for _, phone := range []bool{false, true} {
			var p *san_e2e.Page
			if phone {
				p = s.Page(t, tok, s.MainWarehouse, Phone())
			} else {
				p = s.Page(t, tok, s.MainWarehouse)
			}
			p.Goto("/")
			san_e2e.Expect(p.TestID(c.screen)).ToContainText(c.title)
			var path string
			p.Evaluate(`location.pathname`, &path)
			if path != c.home {
				t.Errorf("%s landed on %s, want %s", c.title, path, c.home)
			}
			if phone {
				NoSideScroll(t, p)
				restoShot(p, c.shot+"-390")
				continue
			}
			restoShot(p, c.shot+"-1280")
			menu := restoMenuText(p)
			for _, not := range []string{"Kasir", "Dasbor", "Menu", "Bahan baku", "Kas & bank"} {
				if strings.Contains(menu, not) {
					t.Errorf("%s's menu shows %q: %s", c.title, not, menu)
				}
			}
			// The till sends them home; the other role's screen is closed.
			p.Goto("/pos")
			san_e2e.Expect(p.TestID(c.screen)).ToBeVisible()
			// Meja and the kitchen screen are work screens: a role without
			// the other one goes home.
			p.Goto(c.other)
			san_e2e.Expect(p.TestID(c.screen)).ToBeVisible()
		}
		// And the server: no till, no money.
		_, err := s.Clients(tok).Sales.StartSale(context.Background(), connect.NewRequest(&posv1.StartSaleRequest{}))
		if connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Errorf("StartSale as %s: %v, want PermissionDenied", c.title, err)
		}
	}
}

// restoShot saves a screenshot for the card's report (JUSTMART_E2E_SHOTS, or
// the package's artifacts folder).
func restoShot(p *san_e2e.Page, name string) { stinShot(p, name) }
