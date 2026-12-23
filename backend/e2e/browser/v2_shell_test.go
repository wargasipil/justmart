package browser

import (
	"context"
	"fmt"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	financev1 "github.com/justmart/backend/gen/finance_iface/v1"
	userv1 "github.com/justmart/backend/gen/user_iface/v1"
	warehousev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
)

// The frontend_v2 shell (P3): the old frontend's moved addresses, a record
// that is not there or not the caller's, the active-warehouse switch in the
// top bar, the user's own default warehouse in Profil, and the bell's total.

// shAllowMissing lets a page log the 404 / 403 its request gets for a record
// that is not there or not the caller's (the page shows its own state).
func shAllowMissing() PageOption {
	return func(o *san_e2e.PageOptions) {
		o.AllowConsole = append(o.AllowConsole, "404 (Not Found)", "403 (Forbidden)")
	}
}

// shNoRawText fails when the page shows the server's English for a failure.
func shNoRawText(p *san_e2e.Page, texts ...string) {
	for _, s := range texts {
		san_e2e.Expect(p.Text(s)).ToHaveCount(0)
	}
}

// shGrant gives user the warehouse w.
func shGrant(t *testing.T, s *Shop, userID string, w Warehouse) {
	t.Helper()
	rpc(s.As.Warehouses.GrantWarehouseAccess(context.Background(),
		connect.NewRequest(&warehousev1.GrantWarehouseAccessRequest{UserId: userID, WarehouseId: w.ID}))).Must(t, "GrantWarehouseAccess")
}

// shOwnerID is the bootstrap owner's user id.
func shOwnerID(t *testing.T, s *Shop) string {
	t.Helper()
	return rpc(s.Clients(s.Owner).Auth.Me(context.Background(), connect.NewRequest(&userv1.MeRequest{}))).Must(t, "Me").GetUser().GetId()
}

// acceptance: LINK-3
func TestV2Shell_OldLinks(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	acc := finAccount(t, s, financev1.AccountType_ACCOUNT_TYPE_CASH, "Kas Laci "+marker(), 100_000, 0)

	for _, phone := range []bool{false, true} {
		opts := []PageOption{}
		if phone {
			opts = append(opts, Phone())
		}
		p := s.OwnerPage(t, opts...)

		// A restock status tab opens Restok on that chip, never a PO called "draft".
		p.Goto("/purchasing/draft")
		p.ExpectURL(`/purchasing\?q=draft$`)
		if !phone {
			san_e2e.Expect(p.CSS(`[role="radio"][aria-checked="true"]`).First()).ToContainText("Draf")
		} else {
			san_e2e.Expect(p.TestID("quick-filter-button")).ToContainText("Draf")
		}
		shNoRawText(p, "purchase order not found", "Data tidak ditemukan")

		p.Goto("/purchasing/suppliers")
		p.ExpectURL(`/inventory/suppliers$`)
		p.Goto("/inventory")
		p.ExpectURL(`/inventory/suppliers$`)
		p.Goto("/inventory/products")
		p.ExpectURL(`/products$`)

		// Keuangan became Kas & bank; its per-day report is Kas & bank > Rekap.
		p.Goto("/finance")
		p.ExpectURL(`/cash-bank$`)
		p.Goto("/finance/accounts/" + acc.GetId())
		p.ExpectURL(`/cash-bank/` + acc.GetId() + `$`)
		san_e2e.Expect(p.Role("heading", acc.GetName()).First()).ToBeVisible()
		p.Goto("/finance/report")
		p.ExpectURL(`/cash-bank/recap$`)
		san_e2e.Expect(p.Text("Halaman tidak ditemukan")).ToHaveCount(0)
		if phone {
			NoSideScroll(t, p)
		}
	}
}

// acceptance: LINK-4
func TestV2Shell_MissingRecordState(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	p := s.OwnerPage(t, shAllowMissing())

	// A restock order that is not there: the page says so, no English toast.
	p.Goto("/purchasing/00000000-0000-0000-0000-0000000000ff")
	san_e2e.Expect(p.TestID("missing-notFound")).ToBeVisible()
	san_e2e.Expect(p.Text("Data tidak ditemukan").First()).ToBeVisible()
	shNoRawText(p, "purchase order not found", "NOT_FOUND", "Gagal memuat")
	stinShot(p, "shell-po-missing-1280")

	// Its edit form too: never an empty form that would save a new order.
	p.Goto("/purchasing/00000000-0000-0000-0000-0000000000ff/edit")
	san_e2e.Expect(p.TestID("missing-notFound")).ToBeVisible()
	san_e2e.Expect(p.Role("button", "Simpan draf")).ToHaveCount(0)

	// Phone: the same state, back to the dashboard from it.
	ph := s.OwnerPage(t, shAllowMissing(), Phone())
	ph.Goto("/orders/00000000-0000-0000-0000-0000000000ff")
	san_e2e.Expect(ph.TestID("missing-notFound")).ToBeVisible()
	NoSideScroll(t, ph)
	stinShot(ph, "shell-order-missing-390")
	ph.TestID("missing-notFound").Role("button", "Kembali ke dasbor").Click()
	ph.ExpectURL(`/$`)
}

// acceptance: LINK-5
func TestV2Shell_CashierOpensAnotherCashiersOrder(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	prod := s.Product(t, "SH-"+m, "Teh Botol "+m, "botol", 5_000)
	s.Stock(t, prod, "B-"+m, 20, 3_000)
	a := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir A "+m)
	b := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir B "+m)
	sale := dashSell(t, s.Clients(s.Login(t, a.Email, a.Password)), dashLine{prod, 2})

	for _, phone := range []bool{false, true} {
		opts := []PageOption{shAllowMissing()}
		if phone {
			opts = append(opts, Phone())
		}
		p := s.Page(t, s.Login(t, b.Email, b.Password), s.MainWarehouse, opts...)
		p.Goto("/orders/" + sale.GetId())
		san_e2e.Expect(p.TestID("missing-noAccess")).ToBeVisible()
		san_e2e.Expect(p.Text("Anda tidak punya akses").First()).ToBeVisible()
		shNoRawText(p, "can only view own sale", "PERMISSION_DENIED", "Gagal memuat")
		if phone {
			stinShot(p, "shell-order-noaccess-390")
		} else {
			stinShot(p, "shell-order-noaccess-1280")
		}
	}

	// The cashier who sold it still opens it.
	pa := s.Page(t, s.Login(t, a.Email, a.Password), s.MainWarehouse)
	pa.Goto("/orders/" + sale.GetId())
	san_e2e.Expect(pa.Text(sale.GetSaleNo()).First()).ToBeVisible()
	san_e2e.Expect(pa.TestID("missing-noAccess")).ToHaveCount(0)
}

// acceptance: WHSW-1
func TestV2Shell_WarehouseSwitchDesktop(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	w2 := s.Warehouse(t, "CB"+m[len(m)-3:], "Cabang Timur "+m)
	shGrant(t, s, shOwnerID(t, s), w2)

	p := s.OwnerPage(t)
	p.Goto("/")
	sw := p.TestID("warehouse-switch")
	san_e2e.Expect(sw).ToBeVisible()
	san_e2e.Expect(sw).ToContainText("MAIN")
	sw.Click()
	menu := p.TestID("warehouse-switch-menu")
	san_e2e.Expect(menu).ToContainText("Hanya untuk sesi ini")
	stinShot(p, "shell-warehouse-menu-1280")
	menu.Role("menuitemradio", w2.Code+" · "+w2.Name).Click()
	san_e2e.Expect(p.Text("Sekarang di " + w2.Name).First()).ToBeVisible()
	san_e2e.Expect(sw).ToContainText(w2.Name)
	stinShot(p, "shell-warehouse-switched-1280")

	// Every page now works in it: the stock pages start on it.
	p.Goto("/inventory/movements")
	san_e2e.Expect(p.TestID("warehouse-picker")).ToContainText(w2.Name)
	san_e2e.Expect(p.TestID("warehouse-switch")).ToContainText(w2.Name)

	// For this session only: the default stays MAIN on the server.
	if d := s.DefaultWarehouse(t, s.Owner); d != s.MainWarehouse {
		t.Fatalf("the switch changed the default warehouse to %q (MAIN is %q)", d, s.MainWarehouse)
	}
}

// acceptance: WHSW-2, WHSW-3
func TestV2Shell_WarehouseSwitchPhoneAndSingle(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	w2 := s.Warehouse(t, "GD"+m[len(m)-3:], "Gudang Belakang "+m)
	multi := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir Dua "+m, w2)
	single := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir Satu "+m)

	p := s.Page(t, s.Login(t, multi.Email, multi.Password), s.MainWarehouse, Phone())
	p.Goto("/")
	sw := p.TestID("warehouse-switch")
	san_e2e.Expect(sw).ToBeVisible()
	san_e2e.Expect(sw).ToContainText("MAIN")
	NoSideScroll(t, p)
	sw.Click()
	san_e2e.Expect(p.TestID("warehouse-switch-menu")).ToBeVisible()
	stinShot(p, "shell-warehouse-menu-390")
	p.TestID("warehouse-switch-menu").Role("menuitemradio", w2.Code+" · "+w2.Name).Click()
	san_e2e.Expect(sw).ToContainText(w2.Code)
	var active string
	p.Evaluate(`localStorage.getItem("justmart_warehouse_id") || ""`, &active)
	if active != w2.ID {
		t.Fatalf("active warehouse = %q after the switch, want %q", active, w2.ID)
	}
	NoSideScroll(t, p)

	// One warehouse: nothing to switch, no chip.
	one := s.Page(t, s.Login(t, single.Email, single.Password), s.MainWarehouse, Phone())
	one.Goto("/")
	san_e2e.Expect(one.TestID("bottom-account")).ToBeVisible()
	san_e2e.Expect(one.TestID("warehouse-switch")).ToHaveCount(0)
	desk := s.Page(t, s.Login(t, single.Email, single.Password), s.MainWarehouse)
	desk.Goto("/")
	san_e2e.Expect(desk.TestID("top-bar")).ToBeVisible()
	san_e2e.Expect(desk.TestID("warehouse-switch")).ToHaveCount(0)
}

// acceptance: PROF-8
func TestV2Shell_DefaultWarehouseInProfile(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	w2 := s.Warehouse(t, "TK"+m[len(m)-3:], "Toko Pasar "+m)
	u := s.User(t, authv1.Role_ROLE_PHARMACIST, "Admin Gudang "+m, w2)

	p := s.Page(t, s.Login(t, u.Email, u.Password), s.MainWarehouse)
	p.Goto("/profile")
	card := p.TestID("prof-warehouse-card")
	san_e2e.Expect(card).ToContainText("Tersimpan di akun Anda")
	chooseNamed(card, "Gudang default", w2.Code+" · "+w2.Name)
	san_e2e.Expect(p.Text("Gudang default disimpan").First()).ToBeVisible()
	stinShot(p, "shell-profile-default-warehouse-1280")
	tok := s.Login(t, u.Email, u.Password)
	if d := s.DefaultWarehouse(t, tok); d != w2.ID {
		t.Fatalf("default warehouse on the server = %q, want %q", d, w2.ID)
	}
	// Profil no longer keeps a device-only warehouse.
	san_e2e.Expect(p.TestID("prof-warehouse-card").Label("Gudang default")).ToHaveCount(1)

	// Another device signs in through the form: the session starts there.
	other := san_e2e.NewPage(t, san_e2e.PageOptions{
		BaseURL:            s.URL,
		Viewport:           san_e2e.Phone,
		LocalStorage:       map[string]string{"justmart_lang": s.Lang, "justmart_warehouse_id": s.MainWarehouse},
		FailOnConsoleError: true,
		AllowConsole:       allowConsole,
	})
	other.Goto("/login")
	other.Label("/email/i").Fill(u.Email)
	other.Label("/kata sandi|password/i").Fill(u.Password)
	other.Role("button", "/^masuk$/i").Click()
	other.ExpectURL(`/$`)
	san_e2e.Expect(other.TestID("warehouse-switch")).ToContainText(w2.Code)
	stinShot(other, "shell-phone-session-default-390")
	var active string
	other.Evaluate(`localStorage.getItem("justmart_warehouse_id") || ""`, &active)
	if active != w2.ID {
		t.Fatalf("a new session starts in %q, want the default %q", active, w2.ID)
	}
}

// acceptance: BELL-5
func TestV2Shell_BellTotal(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	// Only low stock in the bell: MAIN's default cash account (v2.0.1) is
	// taken off, so its owner notice does not count here (FIN-43 has it).
	rpc(s.As.Finance.SetWarehouseAccounts(context.Background(), connect.NewRequest(&financev1.SetWarehouseAccountsRequest{
		WarehouseId: s.MainWarehouse,
	}))).Must(t, "SetWarehouseAccounts")
	// 53 products with no stock: all low, more than the bell lists (50).
	for i := 0; i < 53; i++ {
		s.Product(t, fmt.Sprintf("LOW-%s-%02d", m, i), fmt.Sprintf("Kosong %s %02d", m, i), "pcs", 1_000)
	}
	p := s.OwnerPage(t)
	p.Goto("/")
	san_e2e.Expect(p.TestID("bell-count")).ToHaveAttr("data-count", "53") // the kit draws the number from data-count
	stinShot(p, "shell-bell-total-1280")
	ph := s.OwnerPage(t, Phone())
	ph.Goto("/notifications")
	san_e2e.Expect(ph.Text("/3 produk lain juga menipis/").First()).ToBeVisible()
	san_e2e.Expect(ph.Text("/Di sini tampil 50 dari 53/").First()).ToBeVisible()
	stinShot(ph, "shell-bell-list-390")
	NoSideScroll(t, ph)
}
