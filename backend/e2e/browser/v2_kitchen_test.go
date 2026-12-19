package browser

import (
	"context"
	"net/http"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	posv1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/gen/pos_iface/v1/posifacev1connect"
)

// Dapur, card R8 (mockups resto_kitchen_1 + resto_settings_1): stations
// routed by menu category, the kitchen screen (KDS) for the Dapur role, Siap
// on the Pelayan's Meja, BATAL after firing and the void log every role
// sees, Pengaturan > Dapur & printer and a dish's own station. Helpers carry
// the prefix kit.

func kitKitchen(s *Shop, token string) posifacev1connect.KitchenServiceClient {
	return posifacev1connect.NewKitchenServiceClient(http.DefaultClient, s.URL+"/api", connect.WithInterceptors(bearer(token)))
}

type kitShop struct {
	makanan, minuman string // category ids
	dapur, bar       string // station ids
	tables           map[string]string
	nasi, mie, kopi  *inventoryv1.Product
}

// kitSeed: categories Makanan + Minuman, stations Dapur (Makanan) and Bar
// (Minuman) on the kitchen screen with no printer, area Dalam with tables
// 4 and 6, Nasi Goreng + Mie Goreng (Makanan) and Es Kopi Susu (Minuman).
func kitSeed(t *testing.T, s *Shop, m string, stations bool) kitShop {
	t.Helper()
	ctx := context.Background()
	cats := retCategories(s)
	cat := func(name string) string {
		return rpc(cats.CreateCategory(ctx, connect.NewRequest(&inventoryv1.CreateCategoryRequest{Name: name + " " + m}))).Must(t, "CreateCategory").GetCategory().GetId()
	}
	k := kitShop{tables: map[string]string{}}
	k.makanan, k.minuman = cat("Makanan"), cat("Minuman")
	dish := func(sku, name string, price int64, category string) *inventoryv1.Product {
		p := rpc(s.As.Products.CreateProduct(ctx, connect.NewRequest(&inventoryv1.CreateProductRequest{
			Sku: sku + m, Name: name + " " + m, Unit: "porsi", UnitPrice: price, CategoryId: category,
		}))).Must(t, "CreateProduct "+name).GetProduct()
		s.Stock(t, p, "L"+sku+m, 50, 9000)
		return p
	}
	k.nasi = dish("NG", "Nasi Goreng", 36000, k.makanan)
	k.mie = dish("MG", "Mie Goreng", 32000, k.makanan)
	k.kopi = dish("KS", "Es Kopi Susu", 22000, k.minuman)
	if stations {
		kc := kitKitchen(s, s.Owner.Access)
		k.dapur = rpc(kc.CreateStation(ctx, connect.NewRequest(&posv1.CreateStationRequest{Name: "Dapur", ShowOnScreen: true, CategoryIds: []string{k.makanan}}))).Must(t, "CreateStation Dapur").GetStation().GetId()
		k.bar = rpc(kc.CreateStation(ctx, connect.NewRequest(&posv1.CreateStationRequest{Name: "Bar", ShowOnScreen: true, CategoryIds: []string{k.minuman}}))).Must(t, "CreateStation Bar").GetStation().GetId()
	}
	tc := mejTables(s, s.Owner.Access)
	area := rpc(tc.CreateArea(ctx, connect.NewRequest(&posv1.CreateAreaRequest{Name: "Dalam"}))).Must(t, "CreateArea").GetArea().GetId()
	for _, n := range []string{"4", "6"} {
		k.tables[n] = rpc(tc.CreateTable(ctx, connect.NewRequest(&posv1.CreateTableRequest{AreaId: area, Name: n, Seats: 4}))).Must(t, "CreateTable").GetTable().GetId()
	}
	return k
}

// kitFire opens a table with the dishes and sends them to the kitchen.
func kitFire(t *testing.T, s *Shop, table string, lines map[*inventoryv1.Product]int32) *posv1.Sale {
	t.Helper()
	bill := mejOpenWithDishes(t, s, table, 2, lines)
	return rpc(s.As.Sales.SendSale(context.Background(), connect.NewRequest(&posv1.SendSaleRequest{SaleId: bill.GetId()}))).Must(t, "SendSale").GetSale()
}

// acceptance: RESTO-97
func TestV2Resto_KitchenScreenSelesaiSiapAntar(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	m := marker()
	k := kitSeed(t, s, m, true)
	sale := kitFire(t, s, k.tables["4"], map[*inventoryv1.Product]int32{k.nasi: 2, k.mie: 1, k.kopi: 4})

	// The Dapur role lands on the kitchen screen: one card per station.
	cook := s.User(t, authv1.Role_ROLE_KITCHEN, "Rudi "+m, Warehouse{ID: s.MainWarehouse})
	p := s.Page(t, s.Login(t, cook.Email, cook.Password), s.MainWarehouse)
	p.Goto("/")
	p.ExpectURL("/kitchen")
	san_e2e.Expect(p.TestID("kds")).ToContainText("Layar dapur")
	san_e2e.Expect(p.TestID("kds-station-Dapur")).ToContainText("Dapur 1")
	san_e2e.Expect(p.TestID("kds-station-Bar")).ToContainText("Bar 1")
	cards := p.TestID("kds-card-meja-4")
	san_e2e.Expect(cards).ToHaveCount(2)
	san_e2e.Expect(cards.First()).ToContainText("Meja 4 · R1")
	san_e2e.Expect(cards.First()).ToHaveAttr("data-age", "new")

	// Station chip Dapur: only the food.
	p.TestID("kds-station-Dapur").Click()
	san_e2e.Expect(p.TestID("kds-card-meja-4")).ToHaveCount(1)
	card := p.TestID("kds-card-meja-4")
	san_e2e.Expect(card).ToContainText(k.nasi.GetName())
	san_e2e.Expect(card.TestID("kds-line-" + k.kopi.GetName())).ToHaveCount(0)

	// Tap a dish to strike it.
	line := card.TestID("kds-line-" + k.nasi.GetName())
	line.Click()
	san_e2e.Expect(line).ToHaveAttr("data-struck", "true")
	p.TestID("kds-station-Semua").Click()
	san_e2e.Expect(p.TestID("kds-card-meja-4")).ToHaveCount(2)
	chkSettle()
	restoShot(p, "resto-kds-1280")

	// Selesai on both: the order is Siap.
	p.TestID("kds-card-meja-4").First().TestID("kds-done").Click()
	san_e2e.Expect(p.TestID("kds-card-meja-4")).ToHaveCount(1)
	p.TestID("kds-card-meja-4").TestID("kds-done").Click()
	san_e2e.Expect(p.TestID("kds-empty")).ToBeVisible()

	// Selesai tadi: both tickets, each can go back.
	p.TestID("kds-recent").Click()
	san_e2e.Expect(p.TestID("kds-recent-row")).ToHaveCount(2)
	chkSettle()
	restoShot(p, "resto-kds-recent-1280")
	p.Press("Escape")

	// A phone (or a narrow tablet): the cards stack.
	ph := s.Page(t, s.Login(t, cook.Email, cook.Password), s.MainWarehouse, Phone())
	kitFire(t, s, k.tables["6"], map[*inventoryv1.Product]int32{k.mie: 1})
	ph.Goto("/kitchen")
	san_e2e.Expect(ph.TestID("kds-card-meja-6")).ToBeVisible()
	NoSideScroll(t, ph)
	chkSettle()
	restoShot(ph, "resto-kds-390")

	// The Pelayan's Meja: Siap 1 on the table card and the bell button; Antar
	// marks it Diantar.
	waiter := s.User(t, authv1.Role_ROLE_WAITER, "Andi "+m, Warehouse{ID: s.MainWarehouse})
	wp := s.Page(t, s.Login(t, waiter.Email, waiter.Password), s.MainWarehouse, Phone())
	wp.Goto("/tables")
	san_e2e.Expect(wp.TestID("table-4")).ToContainText("Siap")
	wp.TestID("meja-ready").Click()
	san_e2e.Expect(wp.TestID("ready-Meja 4")).ToBeVisible()
	chkSettle()
	restoShot(wp, "resto-ready-390")
	wp.TestID("ready-Meja 4").TestID("ready-serve").Click()
	san_e2e.Expect(wp.TestID("ready-Meja 4")).ToHaveCount(0)

	got := rpc(kitKitchen(s, s.Owner.Access).ListSaleTickets(context.Background(), connect.NewRequest(&posv1.ListSaleTicketsRequest{SaleId: sale.GetId()}))).Must(t, "ListSaleTickets")
	if got.GetStatus() != posv1.KitchenStatus_KITCHEN_STATUS_SERVED || len(got.GetTickets()) != 2 {
		t.Errorf("order: status %v, %d tickets", got.GetStatus(), len(got.GetTickets()))
	}

	// The order page's Dapur card says Diantar.
	op := s.OwnerPage(t)
	op.Goto("/orders/" + sale.GetId())
	san_e2e.Expect(op.TestID("order-kitchen-status")).ToHaveText("Diantar")
	san_e2e.Expect(op.TestID("order-ticket")).ToHaveCount(2)
}

// acceptance: RESTO-98
func TestV2Resto_BatalAfterFiringAndVoidLog(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	m := marker()
	k := kitSeed(t, s, m, true)
	sale := kitFire(t, s, k.tables["4"], map[*inventoryv1.Product]int32{k.nasi: 2, k.mie: 1})

	// A Kasir takes the Mie Goreng off the table's bill: Batalkan di dapur?
	cashier := s.User(t, authv1.Role_ROLE_CASHIER, "Dewi "+m, Warehouse{ID: s.MainWarehouse})
	p := s.Page(t, s.Login(t, cashier.Email, cashier.Password), s.MainWarehouse)
	p.Goto("/tables/" + k.tables["4"] + "/bill/" + sale.GetId())
	p.TestID("remove-" + k.mie.GetSku()).Click()
	dlg := p.TestID("batal-dialog")
	san_e2e.Expect(dlg).ToContainText("Batalkan di dapur?")
	san_e2e.Expect(dlg).ToContainText("1× " + k.mie.GetName())
	dlg.TestID("batal-reason-changed").Click()
	san_e2e.Expect(dlg.TestID("batal-reason")).ToHaveValue("Tamu ganti pesanan")
	chkSettle()
	restoShot(p, "resto-batal-1280")
	dlg.Role("button", "Batalkan").Click()
	san_e2e.Expect(p.TestID("line-" + k.mie.GetSku())).ToHaveCount(0)

	// The kitchen gets a BATAL card first, closed with Oke.
	cook := s.User(t, authv1.Role_ROLE_KITCHEN, "Rudi "+m, Warehouse{ID: s.MainWarehouse})
	kp := s.Page(t, s.Login(t, cook.Email, cook.Password), s.MainWarehouse)
	kp.Goto("/kitchen")
	first := kp.TestID("kds-cards").CSS("[data-testid^='kds-card-']").First()
	san_e2e.Expect(first).ToHaveAttr("data-kind", "void")
	san_e2e.Expect(first).ToContainText("BATAL")
	san_e2e.Expect(first).ToContainText("oleh Dewi " + m)
	san_e2e.Expect(first).ToContainText("Tamu ganti pesanan")
	chkSettle()
	restoShot(kp, "resto-kds-batal-1280")
	first.TestID("kds-done").Click()
	san_e2e.Expect(kp.CSS("[data-kind='void']")).ToHaveCount(0)

	// The void log: every role, the Pelayan included (here on a phone).
	waiter := s.User(t, authv1.Role_ROLE_WAITER, "Andi "+m, Warehouse{ID: s.MainWarehouse})
	wp := s.Page(t, s.Login(t, waiter.Email, waiter.Password), s.MainWarehouse, Phone())
	wp.Goto("/tables")
	wp.TestID("meja-voids").Click()
	wp.ExpectURL("/voids")
	row := wp.TestID("void-row")
	san_e2e.Expect(row).ToHaveCount(1)
	san_e2e.Expect(row).ToContainText("1× " + k.mie.GetName())
	san_e2e.Expect(row).ToContainText("Meja 4")
	san_e2e.Expect(row).ToContainText("oleh Dewi " + m)
	san_e2e.Expect(row.TestID("void-cooked")).ToHaveText("belum dimasak")
	san_e2e.Expect(wp.TestID("void-total")).ToContainText("/" + rp(32000) + "/")
	NoSideScroll(t, wp)
	chkSettle()
	restoShot(wp, "resto-voids-390")

	// Pesanan's chip opens it too.
	op := s.OwnerPage(t)
	op.Goto("/orders")
	san_e2e.Expect(op.TestID("orders-voids")).ToContainText("1")
	op.TestID("orders-voids").Click()
	op.ExpectURL("/voids")
	san_e2e.Expect(op.TestID("void-row")).ToHaveCount(1)
	chkSettle()
	restoShot(op, "resto-voids-1280")
}

// acceptance: RESTO-99
func TestV2Resto_SettingsDapurPrinter(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	m := marker()
	k := kitSeed(t, s, m, false)
	p := s.OwnerPage(t)
	p.Goto("/settings?section=kitchen")
	san_e2e.Expect(p.TestID("stations-empty")).ToBeVisible()

	// Tambah stasiun: Dapur takes Makanan, no printer, on the screen.
	p.TestID("station-add").Click()
	dlg := p.TestID("station-dialog")
	dlg.TestID("station-name").Fill("Dapur")
	dlg.TestID("station-cat-Makanan " + m).Click()
	dlg.Role("button", "Simpan").Click()
	san_e2e.Expect(p.TestID("station-Dapur")).ToContainText("Makanan " + m)

	// Bar takes Minuman, prints on a LAN printer.
	p.TestID("station-add").Click()
	dlg = p.TestID("station-dialog")
	dlg.TestID("station-name").Fill("Bar")
	dlg.TestID("station-cat-Minuman " + m).Click()
	dlg.TestID("station-kind-lan").Click()
	dlg.TestID("station-address").Fill("192.168.1.40")
	chkSettle()
	restoShot(p, "resto-station-dialog-1280")
	dlg.Role("button", "Simpan").Click()
	bar := p.TestID("station-Bar")
	san_e2e.Expect(bar).ToContainText("Minuman " + m)
	san_e2e.Expect(bar.TestID("station-printer")).ToContainText("192.168.1.40")

	// Warna umur pesanan: 8 / 20 minutes.
	p.TestID("kitchen-warn").Fill("8")
	p.TestID("kitchen-late").Fill("20")
	p.TestID("kitchen-minutes-save").Click()
	san_e2e.Expect(p.TestID("kitchen-minutes-save")).ToBeDisabled()
	p.Goto("/settings?section=kitchen") // a fresh page: no toasts over the card
	san_e2e.Expect(p.TestID("kitchen-warn")).ToHaveValue("8")
	chkSettle()
	restoShot(p, "resto-settings-dapur-1280")

	setup := rpc(kitKitchen(s, s.Owner.Access).GetKitchenSetup(context.Background(), connect.NewRequest(&posv1.GetKitchenSetupRequest{}))).Must(t, "GetKitchenSetup")
	if len(setup.GetStations()) != 2 || setup.GetSettings().GetWarnMinutes() != 8 || setup.GetSettings().GetLateMinutes() != 20 {
		t.Errorf("setup: %d stations, %d/%d min", len(setup.GetStations()), setup.GetSettings().GetWarnMinutes(), setup.GetSettings().GetLateMinutes())
	}
	for _, st := range setup.GetStations() {
		if st.GetName() == "Bar" && (st.GetPrinterKind() != posv1.StationPrinterKind_STATION_PRINTER_KIND_LAN || len(st.GetCategoryIds()) != 1 || st.GetCategoryIds()[0] != k.minuman) {
			t.Errorf("Bar: %+v", st)
		}
	}

	ph := s.Page(t, s.Owner, s.MainWarehouse, Phone())
	ph.Goto("/settings?section=kitchen")
	san_e2e.Expect(ph.TestID("station-Bar")).ToBeVisible()
	NoSideScroll(t, ph)
	chkSettle()
	restoShot(ph, "resto-settings-dapur-390")
	ph.TestID("station-edit-Bar").Click()
	san_e2e.Expect(ph.TestID("station-dialog")).ToBeVisible()
	NoSideScroll(t, ph)
	chkSettle()
	restoShot(ph, "resto-station-dialog-390")
}

// acceptance: RESTO-90
func TestV2Resto_MenuItemOwnStation(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	m := marker()
	k := kitSeed(t, s, m, true)

	// Kentang Goreng is a Makanan made at the Bar: its page says where.
	p := s.OwnerPage(t)
	p.Goto("/products/" + k.mie.GetId() + "?tab=availability")
	picker := p.TestID("menu-station")
	san_e2e.Expect(picker).ToContainText("Ikut kategori (Dapur)")
	picker.Text("Bar").First().Click()
	san_e2e.Expect(p.Text("Stasiun disimpan").First()).ToBeVisible()

	// The next send routes it to the Bar.
	kitFire(t, s, k.tables["4"], map[*inventoryv1.Product]int32{k.nasi: 1, k.mie: 1})
	r := rpc(kitKitchen(s, s.Owner.Access).ListTickets(context.Background(), connect.NewRequest(&posv1.ListTicketsRequest{StationId: k.bar}))).Must(t, "ListTickets")
	if len(r.GetTickets()) != 1 || len(r.GetTickets()[0].GetLines()) != 1 || r.GetTickets()[0].GetLines()[0].GetProductName() != k.mie.GetName() {
		t.Fatalf("Bar tickets: %+v", r.GetTickets())
	}
	p.Goto("/products/" + k.mie.GetId() + "?tab=availability")
	san_e2e.Expect(p.TestID("menu-station")).ToBeVisible()
	p.TestID("menu-station").ScrollIntoView()
	chkSettle()
	restoShot(p, "resto-menu-station-1280")
}
