package browser

import (
	"context"
	"regexp"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	financev1 "github.com/justmart/backend/gen/finance_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	purchasingv1 "github.com/justmart/backend/gen/purchasing_iface/v1"
)

// Card RF1: the statements on screen show what supplier returns did to the
// books, Kas & bank names the money a supplier paid back, Kirim takes the
// day the goods left, and Uang kembali says when there is no account.

// rf1Shop: Kas (opening 1 000 000) takes the sales; one lot of 20 at 4 000
// from a supplier; 2 sold at 10 000; a return of 3 (12 000) settled with
// Uang kembali 9 000 into Kas (Kerugian retur 3 000); a return of 2 (8 000)
// sent and still open. Laba bersih = 20 000 - 8 000 - 3 000 = 9 000.
type rf1Seed struct {
	s       *Shop
	kas     *financev1.FinancialAccount
	refund  *purchasingv1.PurchaseReturn
	m       string
	netWant int64
}

func rf1Shop(t *testing.T) rf1Seed {
	t.Helper()
	s := NewShop(t, V2())
	ctx := context.Background()
	m := marker()
	kas := finAccount(t, s, financev1.AccountType_ACCOUNT_TYPE_CASH, "Kas RF "+m, 1_000_000, 0)
	finTakingsTo(t, s, kas)
	sup := s.Supplier(t, "RF"+m, "PBF Retur "+m)
	prod := s.Product(t, "RF-"+m, "Sirup Retur "+m, "pcs", 10_000)
	lot := retLot(t, s, prod, sup, "RFL-"+m, 20, 4_000)
	finCashSale(t, s, prod, 2)

	settle := func(r *purchasingv1.PurchaseReturn, value int64) *purchasingv1.PurchaseReturn {
		return rpc(s.As.Returns.SettleSupplierReturn(ctx, connect.NewRequest(&purchasingv1.SettleSupplierReturnRequest{
			Id: r.GetId(), MoneyForm: purchasingv1.ReturnMoneyForm_RETURN_MONEY_FORM_REFUND, AccountId: kas.GetId(),
			Lines: []*purchasingv1.SettleLineInput{{ItemId: r.GetItems()[0].GetId(), Kind: purchasingv1.ReturnSettleKind_RETURN_SETTLE_KIND_MONEY, ValueAmount: value}},
		}))).Must(t, "SettleSupplierReturn").GetPurchaseReturn()
	}
	send := func(r *purchasingv1.PurchaseReturn) *purchasingv1.PurchaseReturn {
		return rpc(s.As.Returns.SendSupplierReturn(ctx, connect.NewRequest(&purchasingv1.SendSupplierReturnRequest{Id: r.GetId()}))).
			Must(t, "SendSupplierReturn").GetPurchaseReturn()
	}
	refund := settle(send(retHold(t, s, lot, 3)), 9_000)
	send(retHold(t, s, lot, 2))
	monWaitEntries(t, s, kas.GetId(), 3) // opening, the sale, the supplier refund

	st := finStatementsNow(t, s)
	if st.GetIncome().GetReturnLosses() != 3_000 || st.GetBalance().GetReturnsInTransit() != 8_000 || !st.GetBalance().GetBalanced() ||
		st.GetCashFlow().GetRefundsFromSuppliers() != 9_000 {
		t.Fatalf("seeded statements: losses=%d in transit=%d balanced=%v refunds=%d", st.GetIncome().GetReturnLosses(),
			st.GetBalance().GetReturnsInTransit(), st.GetBalance().GetBalanced(), st.GetCashFlow().GetRefundsFromSuppliers())
	}
	return rf1Seed{s: s, kas: kas, refund: refund, m: m, netWant: st.GetIncome().GetNetProfit()}
}

// rf1RowText is the text of the statement row whose label starts with label
// (the smallest element holding the label and an amount).
func rf1RowText(t *testing.T, p *san_e2e.Page, label string) string {
	t.Helper()
	var out string
	for i := 0; i < 30; i++ {
		p.Evaluate(`(() => {
			const label = `+"`"+label+"`"+`;
			const all = [...document.querySelectorAll('[data-testid="statement-table"] *')]
				.filter(e => e.textContent.trim().startsWith(label) && /\d/.test(e.textContent));
			all.sort((a, b) => a.textContent.length - b.textContent.length);
			return all.length ? all[0].textContent : '';
		})()`, &out)
		if out != "" {
			return out
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Fatalf("no statement row %q", label)
	return ""
}

// rf1ShotAt scrolls the statement row starting with label to the middle of
// the screen, then saves a screenshot (the lines a reviewer must see sit
// below the fold of a statement).
func rf1ShotAt(p *san_e2e.Page, name, label string) {
	var ok bool
	p.Evaluate(`(() => {
		const label = `+"`"+label+"`"+`;
		const el = [...document.querySelectorAll('[data-testid="statement"] *')]
			.filter(e => e.children.length === 0 && e.textContent.trim().startsWith(label))[0];
		if (el) el.scrollIntoView({ block: 'center' });
		return !!el;
	})()`, &ok)
	retShot(p, name)
}

// acceptance: RPT-32
func TestV2RF1_StatementsShowSupplierReturns(t *testing.T) {
	t.Parallel()
	seed := rf1Shop(t)
	s := seed.s
	if seed.netWant != 9_000 {
		t.Fatalf("server net profit %d, want 9 000", seed.netWant)
	}
	query := "?kind=month&date=" + time.Now().Format(time.DateOnly)

	check := func(p *san_e2e.Page, phone bool, tag string) {
		t.Helper()
		p.Goto("/reports/profit-loss" + query)
		san_e2e.Expect(p.Text("/^Kerugian retur/").First()).ToBeVisible()
		if row := rf1RowText(t, p, "LABA (RUGI) BERSIH"); !strings.Contains(row, "9.000") {
			t.Fatalf("%s: Laba bersih row %q, want 9.000", tag, row)
		}
		if row := rf1RowText(t, p, "Kerugian retur"); !strings.Contains(row, "(3.000)") {
			t.Fatalf("%s: Kerugian retur row %q, want (3.000)", tag, row)
		}
		if phone {
			NoSideScroll(t, p)
		}
		rf1ShotAt(p, "rf1-profit-loss-"+tag, "Kerugian retur")

		p.Goto("/reports/balance-sheet" + query)
		san_e2e.Expect(p.TestID("statement-check")).ToHaveAttr("data-balanced", "true")
		san_e2e.Expect(p.Text("/^Piutang pemasok/").First()).ToBeVisible()
		if row := rf1RowText(t, p, "Barang retur dalam perjalanan"); !strings.Contains(row, "8.000") {
			t.Fatalf("%s: in-transit row %q, want 8.000", tag, row)
		}
		if phone {
			NoSideScroll(t, p)
		}
		rf1ShotAt(p, "rf1-balance-sheet-"+tag, "Piutang pemasok")
		rf1ShotAt(p, "rf1-balance-sheet-check-"+tag, "JUMLAH LIABILITAS DAN EKUITAS")

		p.Goto("/reports/cash-flow" + query)
		if row := rf1RowText(t, p, "Uang kembali dari pemasok"); !strings.Contains(row, "9.000") {
			t.Fatalf("%s: supplier refunds row %q, want 9.000", tag, row)
		}
		rf1ShotAt(p, "rf1-cash-flow-"+tag, "Uang kembali dari pemasok")
	}
	check(s.OwnerPage(t), false, "desktop")
	check(s.OwnerPage(t, Phone()), true, "phone")
}

// acceptance: FIN-62
func TestV2RF1_StatementFindsSupplierRefund(t *testing.T) {
	t.Parallel()
	seed := rf1Shop(t)
	s := seed.s
	no := seed.refund.GetReturnNo()

	p := s.OwnerPage(t)
	p.Goto("/cash-bank/" + seed.kas.GetId() + "?tab=statement")
	list := p.TestID("statement-list")
	san_e2e.Expect(list).ToContainText("Uang kembali retur " + no)
	p.TestID("filter").Click()
	p.Role("menuitemradio", "Uang kembali pemasok").Click()
	san_e2e.Expect(p.TestID("filter-chips")).ToContainText("Jenis: Uang kembali pemasok")
	san_e2e.Expect(p.TestID("tab-count-statement")).ToHaveText("1")
	san_e2e.Expect(list).ToContainText("PBF Retur " + seed.m)
	retShot(p, "rf1-statement-supplier-refund-desktop")
	list.Role("link", "Uang kembali retur "+no).Click()
	p.ExpectURL(`/supplier-returns/` + regexp.QuoteMeta(seed.refund.GetId()) + `$`)
	san_e2e.Expect(p.TestID("detail-header")).ToContainText(no)
}

// acceptance: RET-37
func TestV2RF1_SendOnAPastDay(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	sup := s.Supplier(t, "RK"+m, "PBF Kirim "+m)
	prod := s.Product(t, "RK-"+m, "Salep Kirim "+m, "pcs", 5_000)
	lot := retLot(t, s, prod, sup, "RKL-"+m, 10, 2_000)
	r := retHold(t, s, lot, 2)
	day := time.Now().AddDate(0, 0, -3)

	p := s.OwnerPage(t)
	p.Goto("/supplier-returns/" + r.GetId())
	p.TestID("detail-header").Role("button", "Kirim").Click()
	send := p.TestID("send-dialog")
	field := send.Role("combobox", "Tanggal kirim")
	san_e2e.Expect(field).ToBeVisible()
	field.Fill(stkDMY(day))
	field.Press("Enter")
	retShot(p, "rf1-send-date-desktop")
	send.Role("button", "Kirim").Click()
	san_e2e.Expect(send).ToBeHidden()
	san_e2e.Expect(p.TestID("rstep-sent")).ToContainText("Dikirim")
	san_e2e.Expect(p.TestID("return-sent-by")).ToContainText("dikirim ")
	san_e2e.Expect(p.TestID("return-sent-by")).ToContainText(" oleh ")
	retShot(p, "rf1-sent-by-desktop")

	got := rpc(s.As.Returns.GetPurchaseReturn(context.Background(), connect.NewRequest(&purchasingv1.GetPurchaseReturnRequest{Id: r.GetId()}))).
		Must(t, "GetPurchaseReturn").GetPurchaseReturn()
	sent := time.Unix(got.GetSentAt(), 0).In(time.Local)
	if sent.Format(time.DateOnly) != day.Format(time.DateOnly) || got.GetSentBy() == "" {
		t.Fatalf("sent at %s by %q, want %s", sent, got.GetSentBy(), day.Format(time.DateOnly))
	}
	// The goods left on that day: the stock movement is dated then too.
	mv := rpc(s.As.Movements.ListMovements(context.Background(), connect.NewRequest(&inventoryv1.ListMovementsRequest{BatchId: lot.GetId()}))).
		Must(t, "ListMovements").GetMovements()
	found := false
	for _, x := range mv {
		if x.GetQty() == -2 && time.Unix(x.GetCreatedAt(), 0).In(time.Local).Format(time.DateOnly) == day.Format(time.DateOnly) {
			found = true
		}
	}
	if !found {
		t.Fatalf("no -2 movement dated %s: %+v", day.Format(time.DateOnly), mv)
	}

	ph := s.OwnerPage(t, Phone())
	ph.Goto("/supplier-returns/" + r.GetId())
	san_e2e.Expect(ph.TestID("return-sent-by")).ToBeVisible()
	NoSideScroll(t, ph)
	retShot(ph, "rf1-sent-by-phone")
}

// acceptance: RET-40
func TestV2RF1_RefundWithoutAccountSaysSo(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	ctx := context.Background()
	m := marker()
	// Archive every active account (the default "Kas <gudang>" included),
	// after taking it off the warehouse's sales.
	rpc(s.As.Finance.SetWarehouseAccounts(ctx, connect.NewRequest(&financev1.SetWarehouseAccountsRequest{WarehouseId: s.MainWarehouse}))).
		Must(t, "SetWarehouseAccounts")
	accs := rpc(s.As.Finance.ListAccounts(ctx, connect.NewRequest(&financev1.ListAccountsRequest{Limit: 100}))).Must(t, "ListAccounts").GetAccounts()
	for _, a := range accs {
		if a.GetStatus() == financev1.AccountStatus_ACCOUNT_STATUS_ACTIVE {
			rpc(s.As.Finance.ArchiveAccount(ctx, connect.NewRequest(&financev1.ArchiveAccountRequest{Id: a.GetId()}))).Must(t, "ArchiveAccount")
		}
	}
	sup := s.Supplier(t, "RN"+m, "PBF Tanpa Akun "+m)
	prod := s.Product(t, "RN-"+m, "Kasa Retur "+m, "pcs", 5_000)
	lot := retLot(t, s, prod, sup, "RNL-"+m, 10, 2_000)
	r := retHold(t, s, lot, 2)
	rpc(s.As.Returns.SendSupplierReturn(ctx, connect.NewRequest(&purchasingv1.SendSupplierReturnRequest{Id: r.GetId()}))).Must(t, "SendSupplierReturn")

	p := s.OwnerPage(t)
	p.Goto("/supplier-returns/" + r.GetId())
	p.TestID("detail-header").Role("button", "Selesaikan").Click()
	dlg := p.TestID("settle-dialog")
	dlg.TestID("settle-line-RNL-" + m).Text("Uang / kredit").Click()
	dlg.TestID("settle-form-refund").Click()
	hint := dlg.TestID("no-account-hint")
	san_e2e.Expect(hint).ToContainText("Belum ada akun Kas & bank yang aktif")
	retShot(p, "rf1-no-account-desktop")
	hint.Role("link", "Tambah akun di Kas & bank").Click()
	p.ExpectURL(`/cash-bank$`)
}
