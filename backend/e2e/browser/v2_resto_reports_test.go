package browser

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	posv1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// The restaurant's Dasbor, Pesanan and Analitik, card R10 (mockups
// resto_dash_1, resto_orders_1, resto_ana_1). Helpers carry the prefix rep.

type repShop struct {
	es, ayam *inventoryv1.Product
	gofood   string
	tables   map[string]string
}

// repSeed: Kopi (target 25%) and Makanan (35%); Es Kopi Susu Rp 22.000 at a
// cost of 5.000 (23%), Ayam Geprek Rp 27.000 at 10.260 (38%, above its
// target); GoFood at the Kasir price with a 20% commission; tables 4 and 6.
// Three paid orders today (table 4: ayam + 2 es = 71.000; take-away es; GoFood
// es) and one still in the kitchen on table 6.
func repSeed(t *testing.T, s *Shop, m string) repShop {
	t.Helper()
	ctx := context.Background()
	cat := func(name string, target int32) string {
		return rpc(retCategories(s).CreateCategory(ctx, connect.NewRequest(&inventoryv1.CreateCategoryRequest{Name: name + " " + m, FoodCostTargetBp: target}))).
			Must(t, "CreateCategory").GetCategory().GetId()
	}
	kopi, makanan := cat("Kopi", 2500), cat("Makanan", 3500)
	dish := func(sku, name string, price, cost int64, category string) *inventoryv1.Product {
		p := rpc(s.As.Products.CreateProduct(ctx, connect.NewRequest(&inventoryv1.CreateProductRequest{
			Sku: sku + m, Name: name, Unit: "porsi", UnitPrice: price, CategoryId: category,
		}))).Must(t, "CreateProduct "+name).GetProduct()
		s.Stock(t, p, "L"+sku+m, 50, cost)
		return p
	}
	r := repShop{tables: map[string]string{}}
	r.es = dish("ES", "Es Kopi Susu", 22000, 5000, kopi)
	r.ayam = dish("AY", "Ayam Geprek", 27000, 10260, makanan)
	r.gofood = rpc(chnClient(s, s.Owner.Access).CreateChannel(ctx, connect.NewRequest(&posv1.CreateChannelRequest{Channel: &posv1.ChannelInput{
		Name: "GoFood", CommissionBp: 2000, RoundTo: 500, NewAccount: true, Enabled: true,
	}}))).Must(t, "CreateChannel").GetChannel().GetId()
	tc := mejTables(s, s.Owner.Access)
	area := rpc(tc.CreateArea(ctx, connect.NewRequest(&posv1.CreateAreaRequest{Name: "Dalam"}))).Must(t, "CreateArea").GetArea().GetId()
	for _, n := range []string{"4", "6"} {
		r.tables[n] = rpc(tc.CreateTable(ctx, connect.NewRequest(&posv1.CreateTableRequest{AreaId: area, Name: n, Seats: 4}))).Must(t, "CreateTable").GetTable().GetId()
	}

	pay := func(id string) {
		sale := rpc(s.As.Sales.GetSale(ctx, connect.NewRequest(&posv1.GetSaleRequest{Id: id}))).Must(t, "GetSale").GetSale()
		rpc(s.As.Sales.CompleteSale(ctx, connect.NewRequest(&posv1.CompleteSaleRequest{
			SaleId: id, PaymentSource: posv1.PaymentSource_PAYMENT_SOURCE_CASH, PaidAmount: sale.GetTotal(),
		}))).Must(t, "CompleteSale")
	}
	bill := mejOpenWithDishes(t, s, r.tables["4"], 2, map[*inventoryv1.Product]int32{r.ayam: 1, r.es: 2})
	pay(bill.GetId())
	take := sellDraft(t, s, 1, r.es)
	rpc(s.As.Sales.SetOrderInfo(ctx, connect.NewRequest(&posv1.SetOrderInfoRequest{SaleId: take.GetId(), OrderType: posv1.OrderType_ORDER_TYPE_TAKEAWAY}))).Must(t, "SetOrderInfo")
	pay(take.GetId())
	ojol := sellDraft(t, s, 1, r.es)
	rpc(s.As.Sales.SetOrderInfo(ctx, connect.NewRequest(&posv1.SetOrderInfoRequest{SaleId: ojol.GetId(), ChannelId: &r.gofood}))).Must(t, "SetOrderInfo channel")
	pay(ojol.GetId())
	kitFire(t, s, r.tables["6"], map[*inventoryv1.Product]int32{r.es: 1})
	return r
}

// acceptance: RESTO-120
func TestV2Resto_DashboardOwner(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	m := marker()
	repSeed(t, s, m)
	p := s.OwnerPage(t)
	p.Goto("/")

	san_e2e.Expect(p.TestID("tile-sales")).ToContainText("/" + rp(115000) + "/")
	san_e2e.Expect(p.TestID("tile-orders")).ToContainText("3")
	san_e2e.Expect(p.TestID("tile-orders")).ToContainText("/rata-rata/")
	san_e2e.Expect(p.TestID("tile-tables")).ToContainText("1 / 2")
	san_e2e.Expect(p.TestID("tile-tables")).ToContainText("/putaran meja 0,5×/")
	// HPP 4 x 5.000 + 10.260 = 30.260 of 115.000 = 26%; GoFood took 4.400.
	san_e2e.Expect(p.TestID("tile-food-cost")).ToContainText("26%")
	san_e2e.Expect(p.TestID("tile-gross")).ToContainText("/" + rp(115000-30260-4400) + "/")
	san_e2e.Expect(p.TestID("tile-gross")).ToContainText("setelah HPP + komisi ojol")
	san_e2e.Expect(p.TestID("best-menu")).ToContainText("Es Kopi Susu")
	san_e2e.Expect(p.TestID("best-menu")).ToContainText("4 porsi")
	san_e2e.Expect(p.TestID("best-menu")).ToContainText("FC 23%")
	san_e2e.Expect(p.TestID("per-type")).ToContainText("Makan di sini")
	san_e2e.Expect(p.TestID("per-type")).ToContainText("GoFood")
	san_e2e.Expect(p.TestID("todo-kitchen")).ToContainText("/tiket di dapur/")
	san_e2e.Expect(p.TestID("todo-kitchen")).ToHaveAttr("href", "/kitchen")
	san_e2e.Expect(p.TestID("hour-chart")).ToBeVisible()
	chkSettle()
	restoShot(p, "resto-dashboard-1280")

	// The phone is action-first: four tiles, Perlu tindakan, the best sellers.
	ph := s.Page(t, s.Owner, s.MainWarehouse, Phone())
	ph.Goto("/")
	san_e2e.Expect(ph.TestID("todo-kitchen")).ToBeVisible()
	san_e2e.Expect(ph.TestID("best-menu")).ToContainText("Es Kopi Susu")
	san_e2e.Expect(ph.TestID("hour-chart")).ToBeHidden()
	NoSideScroll(t, ph)
	chkSettle()
	restoShot(ph, "resto-dashboard-390")

	// A Kasir keeps the small own-performance dashboard.
	cashier := s.User(t, authv1.Role_ROLE_CASHIER, "Dewi "+m, Warehouse{ID: s.MainWarehouse})
	k := s.Page(t, s.Login(t, cashier.Email, cashier.Password), s.MainWarehouse)
	k.Goto("/")
	san_e2e.Expect(k.CSS("h1")).ToBeVisible()
	san_e2e.Expect(k.TestID("resto-tiles")).ToHaveCount(0)
}

// acceptance: RESTO-121
func TestV2Resto_PesananColumnsAndChips(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	m := marker()
	repSeed(t, s, m)
	p := s.OwnerPage(t)
	p.Goto("/orders")

	table := p.Role("table", "")
	san_e2e.Expect(table).ToContainText("Meja 4")
	san_e2e.Expect(table).ToContainText("Bawa pulang")
	san_e2e.Expect(table).ToContainText("GoFood")
	san_e2e.Expect(table).ToContainText("Dompet GoFood")
	san_e2e.Expect(table).ToContainText("/pelayan \\/ kasir/i")
	san_e2e.Expect(p.Role("radio", "/^Belum bayar\\s*1$/")).ToBeVisible()
	san_e2e.Expect(p.TestID("orders-voids")).ToBeVisible()
	chkSettle()
	restoShot(p, "resto-orders-1280")

	// Belum bayar: table 6's order still in the kitchen.
	p.Role("radio", "/^Belum bayar\\s*1$/").Click()
	san_e2e.Expect(table).ToContainText("Meja 6")
	san_e2e.Expect(table).ToContainText("Belum bayar")
	san_e2e.Expect(table.Role("row", "").Filter("Meja 4")).ToHaveCount(0)

	// The kind chips: Ojol lists the GoFood order only.
	p.Role("radio", "/^Semua/").Click()
	p.TestID("order-kinds").Role("radio", "/Ojol/").Click()
	san_e2e.Expect(table).ToContainText("GoFood")
	san_e2e.Expect(table.Role("row", "").Filter("Meja 4")).ToHaveCount(0)
	san_e2e.Expect(table.Role("row", "").Filter("Bawa pulang")).ToHaveCount(0)

	ph := s.Page(t, s.Owner, s.MainWarehouse, Phone())
	ph.Goto("/orders")
	san_e2e.Expect(ph.TestID("order-kinds")).ToBeVisible()
	// A phone card names what the order was and how it was paid.
	san_e2e.Expect(ph.Text("Dompet GoFood")).ToBeVisible()
	san_e2e.Expect(ph.Text("Meja 4")).ToBeVisible()
	NoSideScroll(t, ph)
	chkSettle()
	restoShot(ph, "resto-orders-390")
}

// acceptance: RESTO-122
func TestV2Resto_AnalitikTabs(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	m := marker()
	repSeed(t, s, m)
	p := s.OwnerPage(t)
	p.Goto("/analytics")

	menu := p.TestID("ana-table-menu")
	san_e2e.Expect(menu).ToContainText("Es Kopi Susu")
	san_e2e.Expect(menu).ToContainText("Ayam Geprek")
	// Ayam's 38% is above Makanan's 35%: amber; Es Kopi's 23% is within 25%.
	san_e2e.Expect(menu.CSS(`[data-tone="over"]`)).ToHaveText("38%")
	san_e2e.Expect(menu.CSS(`[data-tone="ok"]`)).ToHaveText("23%")
	san_e2e.Expect(p.TestID("ana-total")).ToContainText("/3 pesanan/")
	chkSettle()
	restoShot(p, "resto-analitik-menu-1280")

	p.Role("radio", "Per saluran ojol").Click()
	ch := p.TestID("ana-table-channel")
	san_e2e.Expect(ch).ToContainText("Kasir (di toko)")
	san_e2e.Expect(ch).ToContainText("GoFood")
	san_e2e.Expect(ch).ToContainText("/" + rp(4400) + "/")
	p.ExpectURL("tab=channel")
	chkSettle()
	restoShot(p, "resto-analitik-channel-1280")

	p.Role("radio", "Per jam").Click()
	san_e2e.Expect(p.TestID("ana-hour-chart")).ToBeVisible()
	p.Role("radio", "Per jenis pesanan").Click()
	san_e2e.Expect(p.TestID("ana-table-type")).ToContainText("Makan di sini")
	p.Role("radio", "Per pelayan").Click()
	san_e2e.Expect(p.TestID("ana-table-waiter")).ToBeVisible()
	p.Role("radio", "Shift").Click()
	san_e2e.Expect(p.TestID("ana-table-shift")).ToBeVisible()
	p.Role("radio", "Batal").Click()
	san_e2e.Expect(p.TestID("ana-table-void")).ToBeVisible()

	ph := s.Page(t, s.Owner, s.MainWarehouse, Phone())
	ph.Goto("/analytics?tab=channel")
	san_e2e.Expect(ph.TestID("ana-table-channel")).ToContainText("GoFood")
	NoSideScroll(t, ph)
	chkSettle()
	restoShot(ph, "resto-analitik-channel-390")
	ph.Goto("/analytics")
	san_e2e.Expect(ph.TestID("ana-table-menu")).ToContainText("Ayam Geprek")
	NoSideScroll(t, ph)
	chkSettle()
	restoShot(ph, "resto-analitik-menu-390")
}
