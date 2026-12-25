package browser

import (
	"context"
	"regexp"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	financev1 "github.com/justmart/backend/gen/finance_iface/v1"
	posv1 "github.com/justmart/backend/gen/pos_iface/v1"
	userv1 "github.com/justmart/backend/gen/user_iface/v1"
)

// v2.0.3 hotfixes: the opening balance of an existing account, the last
// Pemilik, and the old cashier (/lama) with "Wajib buka kasir".

// p7DefaultCash is MAIN's automatic "Kas <gudang>" account (v2.0.1).
func p7DefaultCash(t *testing.T, s *Shop) (id, name string) {
	t.Helper()
	ws := rpc(s.As.Finance.ListWarehouseAccounts(context.Background(), connect.NewRequest(&financev1.ListWarehouseAccountsRequest{Limit: 50}))).
		Must(t, "ListWarehouseAccounts").GetWarehouses()
	for _, w := range ws {
		if w.GetWarehouseId() == s.MainWarehouse && w.GetDefaultCashAccountId() != "" {
			return w.GetDefaultCashAccountId(), w.GetDefaultCashAccountName()
		}
	}
	t.Fatal("MAIN has no default cash account")
	return "", ""
}

// The bell's "Isi saldo awal laci" opens the account's Saldo awal; the owner
// fills the drawer's opening balance after the account already took a sale,
// and the balance and the Mutasi show it ahead of that sale.
//
// acceptance: FIN-59
func TestV2Fin_OpeningBalanceOnTheAutomaticCashAccount(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	kasID, kasName := p7DefaultCash(t, s)
	prod := s.Product(t, "OB-"+m, "Teh Saldo "+m, "pcs", 12500)
	s.Stock(t, prod, "OB-L"+m, 20, 8000)
	// The sale a moment after the account was made at boot (event-fed rows
	// carry whole seconds; in a shop the first sale comes much later).
	time.Sleep(1100 * time.Millisecond)
	sale := finCashSale(t, s, prod, 2) // 25 000
	monWaitEntries(t, s, kasID, 2)     // opening 0, sale

	p := s.OwnerPage(t)
	p.Goto("/notifications")
	title := "/" + regexp.QuoteMeta("Akun "+kasName+" dibuat otomatis untuk penjualan tunai.") + "/"
	p.Text(title).First().Click()
	dlg := p.Role("dialog", "Saldo awal "+kasName)
	san_e2e.Expect(dlg).ToBeVisible()
	p.ExpectURL(`/cash-bank/` + regexp.QuoteMeta(kasID) + `$`)
	dlg.Label("/^Saldo awal/").Fill("500000")
	dlg.Label("/^Catatan/").Fill("Hitung laci " + m)
	shipShot(p, "p7-opening-dialog-1280")
	dlg.Role("button", "Simpan saldo awal").Click()
	san_e2e.Expect(p.Text("/Saldo awal " + regexp.QuoteMeta(kasName) + " disimpan/").First()).ToBeVisible()
	san_e2e.Expect(dlg).ToBeHidden()
	if b := finBalance(t, s, kasID); b != 525_000 {
		t.Fatalf("Kas balance after the opening balance = %d, want 525000", b)
	}
	// Ringkasan: the opening in force.
	san_e2e.Expect(p.Text("/" + rp(500_000) + " per /").First()).ToBeVisible()

	// Mutasi: the sale's running balance includes the opening before it.
	p.Goto("/cash-bank/" + kasID + "?tab=statement")
	list := p.TestID("statement-list")
	saleRow := list.Role("row", "").Filter(sale.GetSaleNo())
	san_e2e.Expect(saleRow).ToContainText("/" + rp(525_000) + "/")
	san_e2e.Expect(list.Role("row", "").Filter("Hitung laci " + m)).ToContainText("/" + rp(500_000) + "/")
	stinShot(p, "p7-opening-statement-1280")

	// A correction from the "..." menu: only the new figure stays in force.
	p.Goto("/cash-bank/" + kasID)
	p.Role("button", "/^(Lainnya|Aksi lain|More)/").First().Click()
	p.Role("menuitem", "Saldo awal").Click()
	dlg = p.Role("dialog", "Saldo awal "+kasName)
	san_e2e.Expect(dlg.Label("/^Saldo awal/")).ToHaveValue("/^500[.,]000$/")
	dlg.Label("/^Saldo awal/").Fill("450000")
	dlg.Role("button", "Simpan saldo awal").Click()
	san_e2e.Expect(dlg).ToBeHidden()
	if b := finBalance(t, s, kasID); b != 475_000 {
		t.Fatalf("Kas balance after the correction = %d, want 475000", b)
	}
	san_e2e.Expect(p.Text("/" + rp(450_000) + " per /").First()).ToBeVisible()

	ph := s.OwnerPage(t, Phone())
	ph.Goto("/cash-bank/" + kasID + "?opening=1")
	pd := ph.Role("dialog", "Saldo awal "+kasName)
	san_e2e.Expect(pd).ToBeVisible()
	NoSideScroll(t, ph)
	shipShot(ph, "p7-opening-dialog-390")
}

// The only active Pemilik cannot switch themselves off or take another role;
// with a second Pemilik, the first can step down.
//
// acceptance: ROLE-5
func TestV2Users_LastOwnerIsKept(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	ctx := context.Background()
	me := rpc(s.As.Auth.Me(ctx, connect.NewRequest(&userv1.MeRequest{}))).Must(t, "Me").GetUser()
	name := me.GetName()
	if name == "" {
		name = me.GetEmail()
	}
	msg := "/satu-satunya Pemilik yang aktif/"

	p := s.OwnerPage(t)
	p.Goto("/users")
	p.Role("button", "Aksi untuk "+name).Click()
	p.Role("menuitem", "Nonaktifkan").Click()
	ask := p.Role("alertdialog", "")
	san_e2e.Expect(ask).ToBeVisible()
	ask.Role("button", "Nonaktifkan").Click()
	san_e2e.Expect(p.Text(msg).First()).ToBeVisible()
	shipShot(p, "p7-last-owner-deactivate-1280")
	p.Press("Escape")

	p.Goto("/users")
	p.Role("button", "Aksi untuk "+name).Click()
	p.Role("menuitem", "Ubah peran").Click()
	dlg := p.Role("dialog", "")
	san_e2e.Expect(dlg).ToBeVisible()
	chooseNamed(dlg, "Peran", "/^Kasir/")
	dlg.Role("button", "Simpan").Click()
	san_e2e.Expect(p.Text(msg).First()).ToBeVisible()
	shipShot(p, "p7-last-owner-role-1280")
	if u := rpc(s.As.Auth.Me(ctx, connect.NewRequest(&userv1.MeRequest{}))).Must(t, "Me").GetUser(); u.GetRole() != authv1.Role_ROLE_OWNER || !u.GetActive() {
		t.Fatalf("the last owner changed: role %v active %v", u.GetRole(), u.GetActive())
	}

	// A second Pemilik: now the first may be switched off.
	second := s.User(t, authv1.Role_ROLE_OWNER, "Pemilik Dua")
	rpc(s.As.Users.SetUserActive(ctx, connect.NewRequest(&userv1.SetUserActiveRequest{UserId: me.GetId(), Active: false}))).
		Must(t, "SetUserActive first owner with a second one")
	// ... and then the second one is the last. Asked as the second owner:
	// since v2.1.1 a deactivated user's access is cut at once (BF2), so the
	// first owner's token no longer answers.
	secondTok := s.Login(t, second.Email, second.Password)
	_, err := s.Clients(secondTok).Users.SetUserActive(ctx, connect.NewRequest(&userv1.SetUserActiveRequest{UserId: second.ID, Active: false}))
	if err == nil || err.(*connect.Error).Message() != "user.last_owner" {
		t.Fatalf("deactivating the second (now last) owner: %v, want user.last_owner", err)
	}

	ph := s.Page(t, secondTok, s.MainWarehouse, Phone())
	ph.Goto("/users")
	ph.Role("button", "Aksi untuk Pemilik Dua").Click()
	ph.Role("menuitem", "Nonaktifkan").Click()
	ph.Role("alertdialog", "").Role("button", "Nonaktifkan").Click()
	san_e2e.Expect(ph.Text(msg).First()).ToBeVisible()
	NoSideScroll(t, ph)
	shipShot(ph, "p7-last-owner-390")
}

// The old cashier (/lama) with "Wajib buka kasir" on and no shift open says
// so and links to the new Kasir instead of failing at payment; once a shift
// is open (the new Kasir's Buka kasir) it sells, into that shift.
//
// acceptance: SHIFT-15
func TestLama_ShiftRequiredNoticeThenSale(t *testing.T) {
	t.Parallel()
	s := NewShop(t, Shipped(nil))
	ctx := context.Background()
	m := marker()
	sku, name := "LS-"+m, "Lama Shift "+m
	prod := s.Product(t, sku, name, "pcs", 5000)
	s.Stock(t, prod, "LS-B-"+m, 10, 2000)
	rpc(s.As.Shifts.SetShiftSettings(ctx, connect.NewRequest(&posv1.SetShiftSettingsRequest{RequireShift: true}))).Must(t, "SetShiftSettings")

	en := Storage(map[string]string{"justmart_lang": "en"})
	p := s.OwnerPage(t, en)
	openLamaPos(p, sku, name)
	san_e2e.Expect(p.CSS(`[data-shift="none"]`)).ToBeVisible()
	notice := p.TestID("pos-shift-closed")
	san_e2e.Expect(notice).ToBeVisible()
	san_e2e.Expect(notice).ToContainText("The till is not open")
	san_e2e.Expect(notice.Role("link", "Open the till in the new screens")).ToHaveAttr("href", "/pos")
	paidInput(p).Fill("5000")
	p.Press("F8")
	shipShot(p, "p7-lama-shift-closed-1280")
	if n := len(rpc(s.As.Sales.ListSales(ctx, connect.NewRequest(&posv1.ListSalesRequest{Status: posv1.SaleStatus_SALE_STATUS_COMPLETED, Limit: 5}))).
		Must(t, "ListSales").GetSales()); n != 0 {
		t.Fatalf("%d sales completed while the till was closed", n)
	}

	ph := s.OwnerPage(t, Phone(), en)
	ph.Goto("/lama/pos")
	san_e2e.Expect(ph.TestID("pos-shift-closed")).ToBeVisible()
	shipShot(ph, "p7-lama-shift-closed-390")

	// The link leads to the new Kasir.
	notice.Role("link", "Open the till in the new screens").Click()
	p.ExpectURL(`:\d+/pos$`)
	if isLama(p) {
		t.Fatal("the link stayed in /lama")
	}

	// Buka kasir (as the new Kasir does), then the old till sells into it.
	cur := rpc(s.As.Shifts.GetCurrentShift(ctx, connect.NewRequest(&posv1.GetCurrentShiftRequest{}))).Must(t, "GetCurrentShift")
	sh := rpc(s.As.Shifts.OpenShift(ctx, connect.NewRequest(&posv1.OpenShiftRequest{DrawerId: cur.GetDrawer().GetId(), OpeningCash: 100_000}))).
		Must(t, "OpenShift").GetShift()
	openLamaPos(p, sku, name)
	san_e2e.Expect(p.Text("/^1 items?$/")).ToBeVisible()
	san_e2e.Expect(p.CSS(`[data-shift="open"]`)).ToBeVisible()
	san_e2e.Expect(p.TestID("pos-shift-closed")).ToBeHidden()
	// The cart the closed till kept (justmart_pos_draft) plus this one: 2 x 5 000.
	paidInput(p).Fill("10000")
	p.Press("F8")
	receipt := p.Role("dialog", "")
	san_e2e.Expect(receipt).ToBeVisible()
	shipShot(p, "p7-lama-shift-open-sale-1280")
	sales := rpc(s.As.Sales.ListSales(ctx, connect.NewRequest(&posv1.ListSalesRequest{Status: posv1.SaleStatus_SALE_STATUS_COMPLETED, Limit: 5}))).
		Must(t, "ListSales").GetSales()
	if len(sales) != 1 || sales[0].GetShiftId() != sh.GetId() {
		t.Fatalf("want one completed sale in shift %s, got %v", sh.GetId(), sales)
	}
}
