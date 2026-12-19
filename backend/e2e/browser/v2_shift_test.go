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

// Buka / Tutup kasir, card R4 (core, every business type; mockup
// resto_shift_1): "Wajib buka kasir" blocks the Kasir until the drawer is
// opened, kas masuk / keluar, Tutup kasir with the note count and the
// difference, the shift report, the owner's bell and the history. Helpers
// carry the prefix shf.

func shfShot(p *san_e2e.Page, name string) { stinShot(p, name) }

// shfOpenMenu opens the till's drawer chip menu.
func shfOpenMenu(p *san_e2e.Page) {
	p.TestID("pos-shift").Click()
	san_e2e.Expect(p.TestID("pos-shift-menu")).ToBeVisible()
}

// shfSellCash sells one of dish at the till, cash, paid exact.
func shfSellCash(p *san_e2e.Page, dish *inventoryv1.Product, unit string, price int64) {
	p.TestID("pos-search").Fill(dish.GetName())
	p.TestID("result-" + dish.GetSku() + "-" + unit).Click()
	san_e2e.Expect(p.TestID("line-" + dish.GetSku())).ToBeVisible()
	p.TestID("pay-cash").Click()
	p.TestID("pos-paid").Fill(strings.TrimSpace(itoa(price)))
	p.Press("F8")
	san_e2e.Expect(p.TestID("pos-done")).ToBeVisible()
	p.TestID("pos-next").Click()
	san_e2e.Expect(p.TestID("pos-done")).ToBeHidden()
}

func itoa(n int64) string {
	if n == 0 {
		return "0"
	}
	var b []byte
	for n > 0 {
		b = append([]byte{byte('0' + n%10)}, b...)
		n /= 10
	}
	return string(b)
}

// acceptance: SHIFT-12
func TestV2Shift_RequiredOpenMoveCloseReport(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("restaurant"))
	m := marker()
	dish := chkDish(t, s, m, "KS", "Kopi Susu", 20000)

	// The owner turns "Wajib buka kasir" on in Pengaturan ▸ Kasir & laci.
	p := s.OwnerPage(t)
	p.Goto("/settings?section=till")
	san_e2e.Expect(p.Text("Wajib buka kasir").First()).ToBeVisible()
	san_e2e.Expect(p.Text("Laci 1").First()).ToBeVisible()
	p.CSS(`[data-scope="switch"][data-part="control"]`).First().Click()
	san_e2e.Expect(p.Text("Tersimpan").First()).ToBeVisible()
	chkSettle()
	shfShot(p, "shift-settings-1280")
	ph := s.OwnerPage(t, Phone())
	ph.Goto("/settings?section=till")
	san_e2e.Expect(ph.Text("Wajib buka kasir").First()).ToBeVisible()
	NoSideScroll(t, ph)
	shfShot(ph, "shift-settings-390")
	on := rpc(s.As.Shifts.GetShiftSettings(context.Background(), connect.NewRequest(&posv1.GetShiftSettingsRequest{}))).Must(t, "GetShiftSettings")
	if !on.GetRequireShift() {
		t.Fatal("Wajib buka kasir is not on after the switch")
	}

	// The Kasir is blocked until the drawer is opened.
	cashier := s.User(t, authv1.Role_ROLE_CASHIER, "Dewi "+m, Warehouse{ID: s.MainWarehouse})
	k := s.Page(t, s.Login(t, cashier.Email, cashier.Password), s.MainWarehouse)
	k.Goto("/pos")
	san_e2e.Expect(k.TestID("pos-shift-gate")).ToBeVisible()
	open := k.TestID("shift-open")
	san_e2e.Expect(open).ToBeVisible()
	san_e2e.Expect(open).ToContainText("Laci 1")
	san_e2e.Expect(open.TestID("shift-open-last")).ToContainText("belum pernah dibuka")
	open.TestID("shift-open-cash").Fill("300000")
	chkSettle()
	shfShot(k, "shift-open-1280")
	open.TestID("shift-open-submit").Click()
	san_e2e.Expect(k.TestID("pos-shift-gate")).ToBeHidden()
	san_e2e.Expect(k.TestID("pos-shift")).ToHaveAttr("data-state", "open")

	// A cash sale lands in the shift.
	shfSellCash(k, dish, "porsi", 20000)

	// Kas keluar 5.000 for ice.
	shfOpenMenu(k)
	san_e2e.Expect(k.TestID("pos-shift-expected")).ToContainText("/" + rp(320000) + "/")
	k.TestID("pos-shift-move").Click()
	mv := k.TestID("shift-move")
	san_e2e.Expect(mv).ToBeVisible()
	mv.TestID("shift-move-amount").Fill("5000")
	mv.TestID("shift-move-note").Fill("Beli es batu")
	chkSettle()
	shfShot(k, "shift-move-1280")
	mv.TestID("shift-move-submit").Click()
	san_e2e.Expect(mv).ToBeHidden()

	// Tutup kasir: 3 x 100.000 + 1 x 10.000 = 310.000 against 315.000.
	shfOpenMenu(k)
	k.TestID("pos-shift-close").Click()
	cl := k.TestID("shift-close")
	san_e2e.Expect(cl).ToBeVisible()
	san_e2e.Expect(cl.TestID("shift-expected")).ToContainText("/" + rp(315000) + "/")
	cl.TestID("shift-count-100000").Fill("3")
	cl.TestID("shift-count-10000").Fill("1")
	san_e2e.Expect(cl.TestID("shift-counted")).ToContainText("/" + rp(310000) + "/")
	san_e2e.Expect(cl.TestID("shift-difference")).ToContainText("/−" + rp(5000) + "/")
	chkSettle()
	shfShot(k, "shift-close-1280")
	cl.TestID("shift-close-submit").Click()

	// The report opens right after closing.
	rep := k.TestID("shift-report")
	san_e2e.Expect(rep).ToBeVisible()
	san_e2e.Expect(k.TestID("shift-status")).ToContainText("Ditutup")
	san_e2e.Expect(k.TestID("shift-line-opening")).ToContainText("/" + rp(300000) + "/")
	san_e2e.Expect(k.TestID("shift-line-cashSales")).ToContainText("/" + rp(20000) + "/")
	san_e2e.Expect(k.TestID("shift-line-cashOut")).ToContainText("Beli es batu")
	san_e2e.Expect(k.TestID("shift-line-difference")).ToContainText("/−" + rp(5000) + "/")
	chkSettle()
	shfShot(k, "shift-report-1280")

	shifts := rpc(s.As.Shifts.ListShifts(context.Background(), connect.NewRequest(&posv1.ListShiftsRequest{}))).Must(t, "ListShifts").GetShifts()
	if len(shifts) != 1 || shifts[0].GetDifference() != -5000 || shifts[0].GetCountedCash() != 310000 || shifts[0].GetSaleCount() != 1 {
		t.Fatalf("shifts %v: want one closed shift, counted 310.000, difference -5.000, 1 sale", shifts)
	}
	sales := rpc(s.As.Sales.ListSales(context.Background(), connect.NewRequest(&posv1.ListSalesRequest{Limit: 10}))).Must(t, "ListSales").GetSales()
	if len(sales) != 1 || sales[0].GetShiftId() != shifts[0].GetId() {
		t.Fatalf("sales %v: want the sale stamped with shift %s", sales, shifts[0].GetId())
	}

	// The owner: the closed shift in the bell and in Shift kasir.
	p.Goto("/notifications")
	san_e2e.Expect(p.Text("/Laci 1 ditutup/").First()).ToBeVisible()
	p.Goto("/shifts")
	san_e2e.Expect(p.Text("Shift kasir").First()).ToBeVisible()
	san_e2e.Expect(p.Text("/" + rp(310000) + "/").First()).ToBeVisible()
	chkSettle()
	shfShot(p, "shift-list-1280")
	ph.Goto("/shifts")
	san_e2e.Expect(ph.Text("/Laci 1/").First()).ToBeVisible()
	NoSideScroll(t, ph)
	shfShot(ph, "shift-list-390")

	// A phone till: blocked again (the drawer is closed), opened, closed.
	kp := s.Page(t, s.Login(t, cashier.Email, cashier.Password), s.MainWarehouse, Phone())
	kp.Goto("/pos")
	op := kp.TestID("shift-open")
	san_e2e.Expect(op).ToBeVisible()
	san_e2e.Expect(op.TestID("shift-open-last")).ToContainText("/" + rp(310000) + "/")
	chkSettle()
	shfShot(kp, "shift-open-390")
	op.TestID("shift-open-cash").Fill("100000")
	op.TestID("shift-open-submit").Click()
	san_e2e.Expect(kp.TestID("pos-shift")).ToHaveAttr("data-state", "open")
	NoSideScroll(t, kp)
	shfShot(kp, "shift-pos-390")
	shfOpenMenu(kp)
	kp.TestID("pos-shift-move").Click()
	san_e2e.Expect(kp.TestID("shift-move")).ToBeVisible()
	chkSettle()
	shfShot(kp, "shift-move-390")
	kp.Press("Escape")
	san_e2e.Expect(kp.TestID("shift-move")).ToBeHidden()
	shfOpenMenu(kp)
	kp.TestID("pos-shift-close").Click()
	cp := kp.TestID("shift-close")
	san_e2e.Expect(cp).ToBeVisible()
	cp.TestID("shift-count-50000").Fill("2")
	san_e2e.Expect(cp.TestID("shift-difference")).ToContainText("/" + rp(0) + "/")
	chkSettle()
	shfShot(kp, "shift-close-390")
	cp.TestID("shift-close-submit").Click()
	san_e2e.Expect(kp.TestID("shift-report")).ToBeVisible()
	san_e2e.Expect(kp.TestID("shift-report-actions")).ToBeVisible()
	NoSideScroll(t, kp)
	chkSettle()
	shfShot(kp, "shift-report-390")
}

// acceptance: SHIFT-13
func TestV2Shift_OffNoGateEveryPack(t *testing.T) {
	t.Parallel()
	for _, typ := range []string{"retail", "pharmacy"} {
		s := NewShop(t, V2(), Business(typ))
		m := marker()
		item := s.Product(t, "SF"+m+typ[:2], "Teh botol "+m, "pcs", 5000)
		s.Stock(t, item, "LS"+m, 20, 2000)
		cashier := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir "+m, Warehouse{ID: s.MainWarehouse})
		k := s.Page(t, s.Login(t, cashier.Email, cashier.Password), s.MainWarehouse)
		k.Goto("/pos")
		// "Wajib buka kasir" off: no gate, the chip says the drawer is closed.
		san_e2e.Expect(k.TestID("pos-shift")).ToHaveAttr("data-state", "closed")
		san_e2e.Expect(k.TestID("pos-shift-gate")).ToHaveCount(0)
		if typ == "retail" {
			chkSettle()
			shfShot(k, "shift-pos-chip-1280")
		}
		shfSellCash(k, item, "pcs", 5000)
		sales := rpc(s.As.Sales.ListSales(context.Background(), connect.NewRequest(&posv1.ListSalesRequest{Limit: 10}))).Must(t, "ListSales").GetSales()
		if len(sales) != 1 || sales[0].GetShiftId() != "" {
			t.Fatalf("%s: sales %v: want one sale with no shift", typ, sales)
		}
		// The chip opens the drawer from the menu.
		shfOpenMenu(k)
		k.TestID("pos-shift-open").Click()
		op := k.TestID("shift-open")
		san_e2e.Expect(op).ToBeVisible()
		op.TestID("shift-open-cash").Fill("50000")
		op.TestID("shift-open-submit").Click()
		san_e2e.Expect(k.TestID("pos-shift")).ToHaveAttr("data-state", "open")
	}
}
