package browser

import (
	"context"
	"regexp"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	financev1 "github.com/justmart/backend/gen/finance_iface/v1"
)

// v2.0.1: every warehouse without a cash account gets "Kas <warehouse>" at
// boot, so cash sales show in Kas & bank right after the update.

// acceptance: FIN-43
func TestV2Fin_DefaultCashAccountBellAndSale(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	ctx := context.Background()
	m := marker()

	// The boot made it for MAIN and set it as the cash sales account.
	ws := rpc(s.As.Finance.ListWarehouseAccounts(ctx, connect.NewRequest(&financev1.ListWarehouseAccountsRequest{Limit: 50}))).
		Must(t, "ListWarehouseAccounts").GetWarehouses()
	var main *financev1.WarehouseAccounts
	for _, w := range ws {
		if w.GetWarehouseId() == s.MainWarehouse {
			main = w
		}
	}
	if main == nil || main.GetDefaultCashAccountId() == "" || main.GetCashAccountId() != main.GetDefaultCashAccountId() || main.GetNonCashAccountId() != "" {
		t.Fatalf("MAIN warehouse accounts %v: want a default cash account in use and no non-cash account", main)
	}
	kasID, kasName := main.GetDefaultCashAccountId(), main.GetDefaultCashAccountName()
	if want := "Kas " + main.GetWarehouseName(); kasName != want {
		t.Fatalf("default cash account named %q, want %q", kasName, want)
	}
	if b := finBalance(t, s, kasID); b != 0 {
		t.Fatalf("a new default cash account starts at 0, has %d", b)
	}

	// The owner's bell tells about it and opens the account.
	p := s.OwnerPage(t)
	p.Goto("/notifications")
	// The kit prefixes an unread item with a hidden "Belum dibaca:".
	title := "/" + regexp.QuoteMeta("Akun "+kasName+" dibuat otomatis untuk penjualan tunai.") + "/"
	san_e2e.Expect(p.Text(title).First()).ToBeVisible()
	san_e2e.Expect(p.Text(`/Isi saldo awal laci di Kas & bank\./`).First()).ToBeVisible()
	stinShot(p, "fin43-bell-1280")
	p.Text(title).First().Click()
	p.ExpectURL(`/cash-bank/` + regexp.QuoteMeta(kasID) + `$`)
	// v2.0.3: the link opens the account's Saldo awal (FIN-59).
	san_e2e.Expect(p.Role("dialog", "Saldo awal "+kasName)).ToBeVisible()
	p.Role("dialog", "Saldo awal "+kasName).Role("button", "Batal").Click()
	san_e2e.Expect(p.Role("heading", kasName)).ToBeVisible()

	// It is listed in Kas & bank.
	p.Goto("/cash-bank")
	san_e2e.Expect(p.Text(kasName).First()).ToBeVisible()
	stinShot(p, "fin43-cashbank-1280")

	// A cash sale lands in it and shows in its mutasi.
	prod := s.Product(t, "DC-"+m, "Teh Kas "+m, "pcs", 12500)
	s.Stock(t, prod, "DC-L"+m, 20, 8000)
	sale := finCashSale(t, s, prod, 2) // 25 000
	monWaitEntries(t, s, kasID, 2)     // opening, sale
	if b := finBalance(t, s, kasID); b != 25_000 {
		t.Fatalf("Kas balance after the cash sale = %d, want 25000", b)
	}
	p.Goto("/cash-bank/" + kasID + "?tab=statement")
	list := p.TestID("statement-list")
	san_e2e.Expect(list).ToContainText(sale.GetSaleNo())
	san_e2e.Expect(list).ToContainText("/" + rp(25_000) + "/")
	stinShot(p, "fin43-statement-1280")

	ph := s.OwnerPage(t, Phone())
	ph.Goto("/notifications")
	san_e2e.Expect(ph.Text(title).First()).ToBeVisible()
	NoSideScroll(t, ph)
	stinShot(ph, "fin43-bell-390")
	ph.Goto("/cash-bank/" + kasID + "?tab=statement")
	san_e2e.Expect(ph.TestID("statement-list").Role("link", "Penjualan "+sale.GetSaleNo())).ToBeVisible()
	NoSideScroll(t, ph)
	stinShot(ph, "fin43-statement-390")
}
