package browser

import (
	"context"
	"net/http"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/gen/inventory_iface/v1/inventoryifacev1connect"
)

// Menu options, card R6 (mockups resto_mod_1 and the resto_menu_1 rail's
// Pilihan tab): the owner sets a dish's option groups, the Kasir picks them
// in the options dialog with a live price and kitchen-note chips, and a
// line's "Ubah" changes them. Helpers carry the prefix opt.

func optMods(s *Shop) inventoryifacev1connect.ModifierServiceClient {
	return inventoryifacev1connect.NewModifierServiceClient(http.DefaultClient, s.URL+"/api", connect.WithInterceptors(bearer(s.Owner.Access)))
}

func optGroup(t *testing.T, s *Shop, dish *inventoryv1.Product, name string, required bool, max int32) string {
	t.Helper()
	return rpc(optMods(s).CreateOptionGroup(context.Background(), connect.NewRequest(&inventoryv1.CreateOptionGroupRequest{
		ProductId: dish.GetId(), Name: name, Required: required, MaxSelect: max,
	}))).Must(t, "CreateOptionGroup "+name).GetGroupId()
}

func optOption(t *testing.T, s *Shop, group, name string, price int64, isDefault bool) string {
	t.Helper()
	return rpc(optMods(s).CreateOption(context.Background(), connect.NewRequest(&inventoryv1.CreateOptionRequest{
		GroupId: group, Name: name, PriceDelta: price, IsDefault: isDefault,
	}))).Must(t, "CreateOption "+name).GetOptionId()
}

// optNasiGoreng seeds the mockup's Nasi Goreng Kampung (Rp 32.000, stocked):
// Level pedas (required, pick 1), Tambahan (up to 3, Sosis sold out), Nasi
// (pick 1, Normal by default).
func optNasiGoreng(t *testing.T, s *Shop, m string) *inventoryv1.Product {
	t.Helper()
	dish := s.Product(t, "NG"+m, "Nasi Goreng Kampung "+m, "porsi", 32000)
	s.Stock(t, dish, "LN"+m, 50, 9000)
	level := optGroup(t, s, dish, "Level pedas", true, 1)
	for _, n := range []string{"Level 0", "Level 1", "Level 2", "Level 3", "Level 4", "Level 5"} {
		optOption(t, s, level, n, 0, false)
	}
	extra := optGroup(t, s, dish, "Tambahan", false, 3)
	optOption(t, s, extra, "Telur ceplok", 4000, false)
	optOption(t, s, extra, "Kerupuk", 2000, false)
	optOption(t, s, extra, "Ayam suwir", 6000, false)
	sosis := optOption(t, s, extra, "Sosis", 3000, false)
	rpc(optMods(s).SetOptionSoldOut(context.Background(), connect.NewRequest(&inventoryv1.SetOptionSoldOutRequest{Id: sosis, SoldOut: true}))).Must(t, "SetOptionSoldOut")
	nasi := optGroup(t, s, dish, "Nasi", false, 1)
	optOption(t, s, nasi, "Normal", 0, true)
	optOption(t, s, nasi, "Porsi besar", 5000, false)
	return dish
}

// acceptance: RESTO-62
func TestV2Resto_MenuItemOptionsTab(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	m := marker()
	dish := s.Product(t, "NG"+m, "Nasi Goreng Kampung "+m, "porsi", 32000)
	egg := restoIngredient(t, s, "TL"+m, "Telur "+m, "butir")
	s.Stock(t, egg, "LE"+m, 30, 2100)

	p := s.OwnerPage(t)
	p.Goto("/products/" + dish.GetId() + "?tab=options")
	san_e2e.Expect(p.TestID("options-empty")).ToBeVisible()

	// Level pedas: required, pick one.
	p.TestID("options-add-group").Click()
	dlg := p.Role("dialog", "Tambah grup pilihan")
	san_e2e.Expect(dlg).ToBeVisible()
	dlg.TestID("group-name").Fill("Level pedas")
	dlg.TestID("group-required").Click()
	dlg.Role("button", "Simpan").Click()
	san_e2e.Expect(p.Text("Grup Level pedas ditambahkan").First()).ToBeVisible()
	group := p.TestID("options-group-Level pedas")
	san_e2e.Expect(group).ToContainText("Wajib")
	san_e2e.Expect(group).ToContainText("pilih 1")
	p.TestID("options-add-option-Level pedas").Click()
	od := p.Role("dialog", "Tambah pilihan")
	od.TestID("option-name").Fill("Level 3")
	od.Role("button", "Simpan").Click()
	san_e2e.Expect(p.TestID("options-option-Level 3")).ToBeVisible()

	// Tambahan: up to 3; Telur ceplok +4.000 with its own egg.
	p.TestID("options-add-group").Click()
	dlg = p.Role("dialog", "Tambah grup pilihan")
	dlg.TestID("group-name").Fill("Tambahan")
	dlg.TestID("group-multi").Click()
	dlg.TestID("group-max").Fill("3")
	dlg.Role("button", "Simpan").Click()
	san_e2e.Expect(p.TestID("options-group-Tambahan")).ToContainText("maks 3")
	p.TestID("options-add-option-Tambahan").Click()
	od = p.Role("dialog", "Tambah pilihan")
	od.TestID("option-name").Fill("Telur ceplok")
	od.TestID("option-price").Fill("4000")
	od.Role("button", "Simpan").Click()
	san_e2e.Expect(p.TestID("options-option-Telur ceplok")).ToContainText("/" + rp(4000) + "/")
	p.TestID("options-edit-Telur ceplok").Click()
	od = p.Role("dialog", "Ubah pilihan")
	od.TestID("option-ingredient").Fill("Telur " + m)
	od.Text(egg.GetName()).First().Click()
	od.TestID("option-ingredient-qty").Fill("1")
	od.TestID("option-ingredient-add").Click()
	san_e2e.Expect(od.TestID("option-ingredients")).ToContainText(egg.GetName())
	od.Role("button", "Simpan").Click()
	row := p.TestID("options-option-Telur ceplok")
	san_e2e.Expect(row).ToContainText("1 butir")
	san_e2e.Expect(row).ToContainText("/HPP Rp.?" + rp(2100) + "/")
	san_e2e.Expect(p.TestID("options-count")).ToContainText("2 grup pilihan")
	san_e2e.Expect(p.Role("dialog", "Ubah pilihan")).ToBeHidden()
	chkSettle()

	// Habis from the tab.
	p.TestID("options-soldout-Telur ceplok").Click()
	san_e2e.Expect(p.Text("Telur ceplok ditandai habis").First()).ToBeVisible()
	san_e2e.Expect(row).ToContainText("Habis")
	chkSettle()
	restoShot(p, "resto-menu-options-1280")

	ph := s.OwnerPage(t, Phone())
	ph.Goto("/products/" + dish.GetId() + "?tab=options")
	san_e2e.Expect(ph.TestID("options-group-Tambahan")).ToBeVisible()
	NoSideScroll(t, ph)
	restoShot(ph, "resto-menu-options-390")
}

// acceptance: RESTO-63
func TestV2Resto_KasirOptionsDialog(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	m := marker()
	dish := optNasiGoreng(t, s, m)
	cashier := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir "+m, Warehouse{ID: s.MainWarehouse})
	tok := s.Login(t, cashier.Email, cashier.Password)

	k := s.Page(t, tok, s.MainWarehouse)
	k.Goto("/pos")
	k.TestID("pos-search").Fill(dish.GetName())
	row := k.TestID("tile-" + dish.GetSku())
	san_e2e.Expect(row).ToContainText("ada pilihan")
	row.Click()
	dlg := k.TestID("pos-options")
	san_e2e.Expect(dlg).ToBeVisible()
	san_e2e.Expect(dlg.TestID("pos-group-Level pedas")).ToContainText("Wajib")
	san_e2e.Expect(dlg.TestID("pos-option-Sosis")).ToBeDisabled()
	san_e2e.Expect(dlg.TestID("pos-option-Normal")).ToHaveAttr("aria-pressed", "true")

	// Level pedas is required: nothing is added until it is picked.
	dlg.TestID("pos-options-submit").Click()
	san_e2e.Expect(dlg.Text("Pilih Level pedas dulu")).ToBeVisible()
	dlg.TestID("pos-option-Level 3").Click()
	dlg.TestID("pos-option-Telur ceplok").Click()
	dlg.TestID("pos-chip-tanpa bawang").Click()
	san_e2e.Expect(dlg.TestID("pos-options-note")).ToHaveValue("tanpa bawang")
	san_e2e.Expect(dlg.TestID("pos-options-submit")).ToContainText("/" + rp(36000) + "/")
	dlg.Role("button", "Tambah jumlah").Click()
	san_e2e.Expect(dlg.TestID("pos-options-submit")).ToContainText("/Tambah ke pesanan.*" + rp(72000) + "/")
	chkSettle()
	restoShot(k, "resto-pos-options-1280")
	dlg.TestID("pos-options-submit").Click()

	line := k.TestID("line-" + dish.GetSku())
	san_e2e.Expect(line).ToBeVisible()
	san_e2e.Expect(k.TestID("line-options-" + dish.GetSku())).ToContainText("/Level 3 · Telur ceplok \\+Rp.?" + rp(4000) + " · Normal/")
	san_e2e.Expect(k.TestID("line-note-" + dish.GetSku())).ToContainText("Catatan: tanpa bawang")
	san_e2e.Expect(k.TestID("line-total-" + dish.GetSku())).ToContainText("/" + rp(72000) + "/")

	// Ubah: the same dialog on the line; Porsi besar adds 5.000 a portion.
	k.TestID("line-edit-" + dish.GetSku()).Click()
	san_e2e.Expect(dlg).ToBeVisible()
	san_e2e.Expect(dlg.TestID("pos-option-Level 3")).ToHaveAttr("aria-pressed", "true")
	dlg.TestID("pos-option-Porsi besar").Click()
	san_e2e.Expect(dlg.TestID("pos-options-submit")).ToContainText("/Simpan.*" + rp(82000) + "/")
	dlg.TestID("pos-options-submit").Click()
	san_e2e.Expect(k.TestID("line-total-" + dish.GetSku())).ToContainText("/" + rp(82000) + "/")
	san_e2e.Expect(k.TestID("line-options-" + dish.GetSku())).ToContainText("Porsi besar")
	chkSettle()
	restoShot(k, "resto-pos-options-line-1280")

	// A phone gets the dialog full screen.
	kp := s.Page(t, tok, s.MainWarehouse, Phone())
	kp.Goto("/pos")
	kp.TestID("pos-search").Fill(dish.GetName())
	kp.TestID("tile-" + dish.GetSku()).Click()
	pd := kp.TestID("pos-options")
	san_e2e.Expect(pd).ToBeVisible()
	pd.TestID("pos-option-Level 3").Click()
	pd.TestID("pos-option-Telur ceplok").Click()
	san_e2e.Expect(pd.TestID("pos-options-submit")).ToContainText("/Tambah · Rp.?" + rp(36000) + "/")
	NoSideScroll(t, kp)
	chkSettle()
	restoShot(kp, "resto-pos-options-390")
	pd.TestID("pos-options-submit").Click()
	san_e2e.Expect(pd).ToBeHidden()
}
