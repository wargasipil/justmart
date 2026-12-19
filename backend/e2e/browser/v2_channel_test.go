package browser

import (
	"context"
	"net/http"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	financev1 "github.com/justmart/backend/gen/finance_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	posv1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/gen/pos_iface/v1/posifacev1connect"
)

// Saluran penjualan, card R9 (mockups resto_settings_1 + resto_menu_1 +
// resto_kasir_1): GoFood / GrabFood / ShopeeFood typed in by hand. Pengaturan
// > Saluran penjualan, the Kasir's Ojol channel picker (the bill priced for
// the channel, paid by the platform into its wallet) and a menu item's "Harga
// per saluran" tab. Helpers carry the prefix chn.

func chnClient(s *Shop, token string) posifacev1connect.ChannelServiceClient {
	return posifacev1connect.NewChannelServiceClient(http.DefaultClient, s.URL+"/api", connect.WithInterceptors(bearer(token)))
}

// chnGoFood adds GoFood as the mockup has it: +19%, 20% + Rp 1.000, its own
// new wallet.
func chnGoFood(t *testing.T, s *Shop) *posv1.SalesChannel {
	t.Helper()
	return rpc(chnClient(s, s.Owner.Access).CreateChannel(context.Background(), connect.NewRequest(&posv1.CreateChannelRequest{Channel: &posv1.ChannelInput{
		Name: "GoFood", MarkupBp: 1900, CommissionBp: 2000, CommissionFee: 1000, RoundTo: 500, NewAccount: true, Enabled: true,
	}}))).Must(t, "CreateChannel").GetChannel()
}

// chnDish: Nasi Goreng Kampung at Rp 32.000 (stocked), in a category.
func chnDish(t *testing.T, s *Shop, m string) *inventoryv1.Product {
	t.Helper()
	ctx := context.Background()
	cat := rpc(retCategories(s).CreateCategory(ctx, connect.NewRequest(&inventoryv1.CreateCategoryRequest{Name: "Makanan " + m}))).Must(t, "CreateCategory").GetCategory().GetId()
	p := rpc(s.As.Products.CreateProduct(ctx, connect.NewRequest(&inventoryv1.CreateProductRequest{
		Sku: "NGK" + m, Name: "Nasi Goreng Kampung " + m, Unit: "porsi", UnitPrice: 32000, CategoryId: cat,
	}))).Must(t, "CreateProduct").GetProduct()
	s.Stock(t, p, "LNGK"+m, 50, 9000)
	return p
}

// acceptance: RESTO-109
func TestV2Resto_SettingsSaluranPenjualan(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	p := s.OwnerPage(t)
	p.Goto("/settings?section=channels")
	san_e2e.Expect(p.TestID("channels-empty")).ToBeVisible()

	// Tambah saluran starts from GoFood: +19%, 20% + Rp 1.000, a new wallet.
	p.TestID("channel-add").Click()
	dlg := p.TestID("channel-dialog")
	san_e2e.Expect(dlg.TestID("channel-name")).ToHaveValue("GoFood")
	san_e2e.Expect(dlg.TestID("channel-markup")).ToHaveValue("19")
	san_e2e.Expect(dlg.TestID("channel-example")).ToContainText("/" + rp(38000) + "/")
	chkSettle()
	restoShot(p, "resto-channel-dialog-1280")
	dlg.Role("button", "Simpan").Click()
	gf := p.TestID("channel-GoFood")
	san_e2e.Expect(gf.TestID("channel-terms-GoFood")).ToContainText("/Harga \\+19% dari harga kasir · komisi 20% \\+ Rp.?1[.,]000/")
	san_e2e.Expect(gf.TestID("channel-account-GoFood")).ToHaveText("Dompet GoFood")

	// The next one starts from GrabFood; ShopeeFood typed in with its own %.
	p.TestID("channel-add").Click()
	dlg = p.TestID("channel-dialog")
	san_e2e.Expect(dlg.TestID("channel-name")).ToHaveValue("GrabFood")
	dlg.Role("button", "Simpan").Click()
	san_e2e.Expect(p.TestID("channel-GrabFood")).ToBeVisible()
	p.TestID("channel-add").Click()
	dlg = p.TestID("channel-dialog")
	dlg.TestID("channel-preset-ShopeeFood").Click()
	san_e2e.Expect(dlg.TestID("channel-markup")).ToHaveValue("16")
	dlg.Role("button", "Simpan").Click()
	san_e2e.Expect(p.TestID("channel-terms-ShopeeFood")).ToContainText("+16%")

	// The switch takes GrabFood off the Kasir.
	p.TestID("channel-GrabFood").CSS(`[data-scope="switch"][data-part="control"]`).Click()
	ok := false
	for i := 0; i < 40 && !ok; i++ {
		list := rpc(chnClient(s, s.Owner.Access).ListChannels(context.Background(), connect.NewRequest(&posv1.ListChannelsRequest{EnabledOnly: true}))).Must(t, "ListChannels")
		ok = list.GetTotal() == 2
		if !ok {
			time.Sleep(100 * time.Millisecond)
		}
	}
	if !ok {
		t.Errorf("GrabFood still offered at the Kasir")
	}
	p.Goto("/settings?section=channels")
	san_e2e.Expect(p.TestID("channel-ShopeeFood")).ToBeVisible()
	chkSettle()
	restoShot(p, "resto-settings-saluran-1280")

	ph := s.Page(t, s.Owner, s.MainWarehouse, Phone())
	ph.Goto("/settings?section=channels")
	san_e2e.Expect(ph.TestID("channel-GoFood")).ToBeVisible()
	NoSideScroll(t, ph)
	chkSettle()
	restoShot(ph, "resto-settings-saluran-390")
	ph.TestID("channel-edit-GoFood").Click()
	san_e2e.Expect(ph.TestID("channel-dialog")).ToBeVisible()
	NoSideScroll(t, ph)
	chkSettle()
	restoShot(ph, "resto-channel-dialog-390")
}

// acceptance: RESTO-110
func TestV2Resto_KasirOjolChannel(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	m := marker()
	gf := chnGoFood(t, s)
	dish := chnDish(t, s, m)
	cashier := s.User(t, authv1.Role_ROLE_CASHIER, "Dewi "+m, Warehouse{ID: s.MainWarehouse})
	k := s.Page(t, s.Login(t, cashier.Email, cashier.Password), s.MainWarehouse)
	k.Goto("/pos")

	k.TestID("tile-" + dish.GetSku()).Click()
	san_e2e.Expect(k.TestID("line-total-" + dish.GetSku())).ToContainText("/" + rp(32000) + "/")
	// Ojol with one channel picks GoFood; the bill is priced for it.
	k.TestID("type-ojol").Click()
	san_e2e.Expect(k.TestID("kasir-channel-GoFood")).ToHaveAttr("aria-checked", "true")
	san_e2e.Expect(k.TestID("line-total-" + dish.GetSku())).ToContainText("/" + rp(38000) + "/")
	san_e2e.Expect(k.TestID("total-service")).ToHaveCount(0)
	k.TestID("kasir-channel-ref").Fill("GF-8812")
	k.TestID("kasir-channel-ref").Press("Enter")
	k.TestID("order-name").Fill("Budi")
	k.TestID("order-name").Press("Enter")
	// The platform pays: no methods, no change.
	san_e2e.Expect(k.TestID("kasir-channel-paid")).ToContainText("Dibayar lewat GoFood")
	san_e2e.Expect(k.TestID("kasir-channel-paid")).ToContainText("Dompet GoFood")
	san_e2e.Expect(k.TestID("pay-cash")).ToHaveCount(0)
	san_e2e.Expect(k.TestID("pos-finish")).ToContainText("Selesai & kirim ke dapur")
	chkSettle()
	restoShot(k, "resto-kasir-ojol-1280")
	k.TestID("pos-finish").Click()
	san_e2e.Expect(k.TestID("pos-done")).ToBeVisible()

	// The sale: paid by GoFood, its commission frozen; the wallet gets the
	// total less the commission (Keuangan, through the event bus).
	sales := rpc(s.As.Sales.ListSales(context.Background(), connect.NewRequest(&posv1.ListSalesRequest{Limit: 5}))).Must(t, "ListSales").GetSales()
	if len(sales) == 0 {
		t.Fatal("no sale")
	}
	sale := rpc(s.As.Sales.GetSale(context.Background(), connect.NewRequest(&posv1.GetSaleRequest{Id: sales[0].GetId()}))).Must(t, "GetSale").GetSale()
	if sale.GetChannelName() != "GoFood" || sale.GetChannelRef() != "GF-8812" || sale.GetTotal() != 38000 || sale.GetChannelCommission() != 8600 ||
		sale.GetPaymentSource() != posv1.PaymentSource_PAYMENT_SOURCE_NON_CASH {
		t.Errorf("sale: %s %s total %d commission %d %v", sale.GetChannelName(), sale.GetChannelRef(), sale.GetTotal(), sale.GetChannelCommission(), sale.GetPaymentSource())
	}
	var bal int64
	for i := 0; i < 50; i++ {
		bal = rpc(s.As.Finance.GetAccount(context.Background(), connect.NewRequest(&financev1.GetAccountRequest{Id: gf.GetAccountId()}))).Must(t, "GetAccount").GetAccount().GetBalance()
		if bal == 38000-8600 {
			break
		}
		time.Sleep(200 * time.Millisecond)
	}
	if bal != 29400 {
		t.Errorf("Dompet GoFood balance %d, want 29400", bal)
	}

	// The order page names the channel, the commission and the net.
	o := s.OwnerPage(t)
	o.Goto("/orders/" + sale.GetId())
	card := o.TestID("card-channel")
	san_e2e.Expect(card.TestID("order-channel-name")).ToHaveText("GoFood")
	san_e2e.Expect(card.TestID("order-channel-commission")).ToContainText("/" + rp(8600) + "/")
	san_e2e.Expect(card.TestID("order-channel-net")).ToContainText("/" + rp(29400) + "/")

	// On a phone: Pesanan has the picker, Bayar says the platform pays.
	ph := s.Page(t, s.Login(t, cashier.Email, cashier.Password), s.MainWarehouse, Phone())
	ph.Goto("/pos")
	ph.TestID("tile-" + dish.GetSku()).Click()
	ph.TestID("kasir-view-order").Click()
	ph.TestID("type-ojol").Click()
	san_e2e.Expect(ph.TestID("kasir-channel-GoFood")).ToHaveAttr("aria-checked", "true")
	NoSideScroll(t, ph)
	chkSettle()
	restoShot(ph, "resto-kasir-ojol-order-390")
	ph.TestID("kasir-to-pay").Click()
	san_e2e.Expect(ph.TestID("kasir-channel-paid")).ToBeVisible()
	NoSideScroll(t, ph)
	chkSettle()
	restoShot(ph, "resto-kasir-ojol-pay-390")
}

// acceptance: RESTO-111
func TestV2Resto_MenuItemHargaPerSaluran(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	m := marker()
	chnGoFood(t, s)
	rpc(chnClient(s, s.Owner.Access).CreateChannel(context.Background(), connect.NewRequest(&posv1.CreateChannelRequest{Channel: &posv1.ChannelInput{
		Name: "ShopeeFood", MarkupBp: 1600, CommissionBp: 2000, RoundTo: 500, NewAccount: true, Enabled: true,
	}}))).Must(t, "CreateChannel ShopeeFood")
	dish := chnDish(t, s, m)
	// HPP Rp 9.745 from the recipe (one bumbu pack at its purchase price).
	pack := restoIngredient(t, s, "BB"+m, "Paket bumbu "+m, "pcs")
	s.Stock(t, pack, "LBB"+m, 20, 9745)
	rcpLine(t, s, dish, pack, 1)

	p := s.OwnerPage(t)
	p.Goto("/products/" + dish.GetId() + "?tab=channels")
	san_e2e.Expect(p.TestID("channel-price-kasir")).ToContainText("/" + rp(32000) + "/")
	san_e2e.Expect(p.TestID("channel-price-GoFood")).ToContainText("/" + rp(38000) + "/")
	san_e2e.Expect(p.TestID("channel-price-ShopeeFood")).ToContainText("/" + rp(37000) + "/")
	san_e2e.Expect(p.TestID("channel-net-note")).ToContainText("/GoFood: Rp.?" + rp(19655) + "/")
	chkSettle()
	restoShot(p, "resto-menu-saluran-1280")

	// Ubah harga: GoFood at its own Rp 39.500.
	p.TestID("channel-prices-edit").Click()
	dlg := p.TestID("channel-price-dialog")
	dlg.TestID("channel-price-input-GoFood").Fill("39500")
	dlg.Role("button", "Simpan").Click()
	san_e2e.Expect(p.TestID("channel-price-GoFood")).ToContainText("harga sendiri")
	san_e2e.Expect(p.TestID("channel-price-GoFood")).ToContainText("/" + rp(39500) + "/")

	ph := s.Page(t, s.Owner, s.MainWarehouse, Phone())
	ph.Goto("/products/" + dish.GetId() + "?tab=channels")
	san_e2e.Expect(ph.TestID("channel-price-GoFood")).ToBeVisible()
	NoSideScroll(t, ph)
	chkSettle()
	restoShot(ph, "resto-menu-saluran-390")

	// A cashier reads the tab, without Ubah harga.
	cashier := s.User(t, authv1.Role_ROLE_CASHIER, "Dewi "+m, Warehouse{ID: s.MainWarehouse})
	c := s.Page(t, s.Login(t, cashier.Email, cashier.Password), s.MainWarehouse)
	c.Goto("/products/" + dish.GetId() + "?tab=channels")
	san_e2e.Expect(c.TestID("channel-price-GoFood")).ToBeVisible()
	san_e2e.Expect(c.TestID("channel-prices-edit")).ToHaveCount(0)
}
