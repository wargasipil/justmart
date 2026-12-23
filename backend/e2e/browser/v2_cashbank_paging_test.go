package browser

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/glebarez/sqlite"
	"github.com/wargasipil/san_e2e"
	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"

	financev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// Kas & bank Mutasi paging (v2.0.2, P6): the statement is server-paged, 40
// rows a page, and the account's "Masuk / Keluar bulan ini" are the server's
// sums over the whole month, not over a page of rows.

// pgCapital books a capital movement now on acc over the API.
func pgCapital(t *testing.T, s *Shop, acc string, dir financev1.CapitalDirection, amount int64, note string, occurredOn int64) {
	t.Helper()
	rpc(s.As.Finance.RecordCapital(context.Background(), connect.NewRequest(&financev1.RecordCapitalRequest{
		AccountId: acc, Direction: dir, Amount: amount, Note: note, OccurredOn: occurredOn,
	}))).Must(t, "RecordCapital")
}

// pgRowTexts is the text of each statement row (desktop table rows or phone
// cards) the page shows now.
func pgRowTexts(p *san_e2e.Page) []string {
	var out []string
	p.Evaluate(`(() => {
		const root = document.querySelector('[data-testid="statement-list"]');
		if (!root) return [];
		const rows = root.querySelectorAll('tbody tr');
		const list = rows.length ? rows : root.querySelectorAll('[data-testid="data-card"], li');
		return Array.from(list).map((r) => r.innerText.replace(/\s+/g, " ").trim());
	})()`, &out)
	return out
}

// pgWaitRows waits until the statement shows n rows, the first holding first.
func pgWaitRows(t *testing.T, p *san_e2e.Page, n int, first string) []string {
	t.Helper()
	var rows []string
	for i := 0; i < 100; i++ {
		rows = pgRowTexts(p)
		if len(rows) == n && (first == "" || strings.Contains(rows[0], first)) {
			return rows
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Fatalf("statement never showed %d rows starting with %q; got %d: %q", n, first, len(rows), rows)
	return nil
}

// acceptance: FIN-45
func TestV2Money_StatementPages(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	ctx := context.Background()
	m := marker()
	kas := finAccount(t, s, financev1.AccountType_ACCOUNT_TYPE_CASH, "Kas Halaman "+m, 0, 0)
	bank := finAccount(t, s, financev1.AccountType_ACCOUNT_TYPE_BANK, "Bank Halaman "+m, 0, 0)
	// 45 days ago: before this month, so only "Semua waktu" shows it.
	pgCapital(t, s, kas.GetId(), financev1.CapitalDirection_CAPITAL_DIRECTION_IN, 300_000, "Modal lama "+m, time.Now().AddDate(0, 0, -45).Unix())
	// This month: the account's opening (Saldo awal 0, posted when it was
	// made), 45 capital rows (Setoran 01..45, 1 000 x n), then 5 transfers of
	// 10 000 to the bank: 51 rows, the transfers the newest.
	for i := 1; i <= 45; i++ {
		pgCapital(t, s, kas.GetId(), financev1.CapitalDirection_CAPITAL_DIRECTION_IN, int64(i)*1000, fmt.Sprintf("Setoran %02d %s", i, m), 0)
	}
	for i := 1; i <= 5; i++ {
		rpc(s.As.Finance.TransferFunds(ctx, connect.NewRequest(&financev1.TransferFundsRequest{
			FromAccountId: kas.GetId(), ToAccountId: bank.GetId(), Amount: 10_000, Note: fmt.Sprintf("Setor bank %d %s", i, m),
		}))).Must(t, "TransferFunds")
	}

	p := s.OwnerPage(t)
	p.Goto("/cash-bank/" + kas.GetId() + "?tab=statement")
	list := p.TestID("statement-list")
	// Page 1: the 40 newest, the 5 transfers first, down to Setoran 11.
	rows := pgWaitRows(t, p, 40, "Setor bank 5 "+m)
	if !strings.Contains(rows[39], "Setoran 11 "+m) {
		t.Fatalf("page 1 should end at Setoran 11, got %q", rows[39])
	}
	san_e2e.Expect(p.Text("1–40 dari 51")).ToBeVisible()
	// The running balance: after Setoran 11 the drawer held
	// 300 000 + 1 000 x (1+...+11) = 366 000.
	if !strings.Contains(rows[39], "366.000") {
		t.Fatalf("page 1's last row should show the balance 366.000, got %q", rows[39])
	}
	san_e2e.Expect(list.Text("Modal lama " + m)).ToHaveCount(0)

	// Page 2: the 11 older ones, the balance carries on (355 000 after
	// Setoran 10, 301 000 after Setoran 01), the opening last.
	p.Role("button", "Halaman berikutnya").Click()
	rows = pgWaitRows(t, p, 11, "Setoran 10 "+m)
	if !strings.Contains(rows[0], "355.000") || !strings.Contains(rows[9], "Setoran 01 "+m) || !strings.Contains(rows[9], "301.000") ||
		!strings.Contains(rows[10], "Saldo awal") {
		t.Fatalf("page 2 rows/balances wrong: first %q, Setoran 01 %q, last %q", rows[0], rows[9], rows[10])
	}
	san_e2e.Expect(p.Text("41–51 dari 51")).ToBeVisible()
	p.Text("41–51 dari 51").ScrollIntoView()
	stinShot(p, "fin45-statement-page2-desktop")

	// A Jenis on page 2 goes back to page 1 with the new total.
	p.TestID("filter").Click()
	p.Role("menuitemradio", "Pindah dana").Click()
	rows = pgWaitRows(t, p, 5, "Setor bank 5 "+m)
	san_e2e.Expect(p.Text("1–5 dari 5")).ToBeVisible()
	san_e2e.Expect(p.Role("button", "Halaman berikutnya")).ToHaveCount(0)
	p.Role("button", "Hapus filter Jenis: Pindah dana").Click()
	pgWaitRows(t, p, 40, "Setor bank 5 "+m)

	// A new period on page 2 goes back to page 1 too: Semua waktu = 52 rows.
	p.Role("button", "Halaman berikutnya").Click()
	pgWaitRows(t, p, 11, "Setoran 10 "+m)
	p.TestID("statement-period").Click()
	p.TestID("statement-period-all").Click()
	pgWaitRows(t, p, 40, "Setor bank 5 "+m)
	san_e2e.Expect(p.Text("1–40 dari 52")).ToBeVisible()
	p.Role("button", "Halaman berikutnya").Click()
	rows = pgWaitRows(t, p, 12, "Setoran 10 "+m)
	if !strings.Contains(rows[11], "Modal lama "+m) {
		t.Fatalf("Semua waktu page 2 should end with the old capital, got %q", rows[11])
	}

	// The account's month tiles: money in = the 45 capital rows (1 035 000),
	// money out = the 5 transfers (50 000); the old capital is last month.
	p.Goto("/cash-bank/" + kas.GetId())
	san_e2e.Expect(p.Text("Masuk bulan ini")).ToBeVisible()
	pgExpectTile(t, p, "Masuk bulan ini", "1.035.000")
	pgExpectTile(t, p, "Keluar bulan ini", "50.000")

	// Phone: the cards page the same way.
	ph := s.OwnerPage(t, Phone())
	ph.Goto("/cash-bank/" + kas.GetId() + "?tab=statement")
	pgWaitRows(t, ph, 40, "Setor bank 5 "+m)
	san_e2e.Expect(ph.Text("1–40 dari 51")).ToBeVisible()
	ph.Role("button", "Halaman berikutnya").Click()
	rows = pgWaitRows(t, ph, 11, "Setoran 10 "+m)
	if !strings.Contains(rows[9], "Setoran 01 "+m) {
		t.Fatalf("phone page 2 should hold Setoran 01, got %q", rows[9])
	}
	san_e2e.Expect(ph.Text("41–51 dari 51")).ToBeVisible()
	NoSideScroll(t, ph)
	ph.Text("41–51 dari 51").ScrollIntoView()
	stinShot(ph, "fin45-statement-page2-phone")
	// A Jenis from the phone sheet goes back to page 1.
	ph.TestID("filter-sheet-button").Click()
	ph.Role("button", "/^Pindah dana$/").Click()
	ph.Press("Escape")
	pgWaitRows(t, ph, 5, "Setor bank 5 "+m)
	san_e2e.Expect(ph.Text("1–5 dari 5")).ToBeVisible()
}

// pgExpectTile expects the summary tile labelled label to show value.
func pgExpectTile(t *testing.T, p *san_e2e.Page, label, value string) {
	t.Helper()
	san_e2e.Expect(p.TestID("summary-tile").Filter(label)).ToContainText(value)
}

// acceptance: FIN-49
// A busy till: 1 100 movements this month (more than the 1 000 rows a page
// can hold). The month tiles still add up every one of them.
func TestV2Money_MonthTilesCountEveryMovement(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	kas := finAccount(t, s, financev1.AccountType_ACCOUNT_TYPE_CASH, "Kas Ramai "+m, 0, 0)
	// 550 in and 550 out of 1 000 each, alternating, written straight into the
	// ledger (1 100 API calls would only slow the test): they net to 0, so the
	// account's balance stays right. seq far above what the API hands out.
	db, err := gorm.Open(sqlite.Open("file:"+s.DBPath+"?_pragma=busy_timeout(5000)"), &gorm.Config{Logger: gormlogger.Default.LogMode(gormlogger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, _ := db.DB()
	defer sqlDB.Close()
	start := time.Now().Add(-30 * time.Minute)
	if start.Month() != time.Now().Month() {
		start = time.Now().Add(-time.Minute)
	}
	rows := make([]model.FinancialAccountEntry, 0, 1100)
	for i := 0; i < 1100; i++ {
		amount := int64(1000)
		if i%2 == 1 {
			amount = -1000
		}
		rows = append(rows, model.FinancialAccountEntry{
			ID: fmt.Sprintf("00000000-0000-4000-8000-%012d", i), AccountID: kas.GetId(), Seq: int64(100_000 + i),
			Kind: "CAPITAL", Amount: amount, BalanceAfter: 0, OccurredAt: start.Add(time.Duration(i) * time.Millisecond),
			Note: "Kas ramai " + m, CreatedAt: time.Now(),
		})
	}
	if err := db.CreateInBatches(rows, 200).Error; err != nil {
		t.Fatal(err)
	}

	p := s.OwnerPage(t)
	p.Goto("/cash-bank/" + kas.GetId())
	san_e2e.Expect(p.Text("Masuk bulan ini")).ToBeVisible()
	// A page of 1 000 rows would show 500 000 each way.
	pgExpectTile(t, p, "Masuk bulan ini", "550.000")
	pgExpectTile(t, p, "Keluar bulan ini", "550.000")
	stinShot(p, "fin49-month-tiles-desktop")
	ph := s.OwnerPage(t, Phone())
	ph.Goto("/cash-bank/" + kas.GetId())
	pgExpectTile(t, ph, "Masuk bulan ini", "550.000")
	pgExpectTile(t, ph, "Keluar bulan ini", "550.000")
	NoSideScroll(t, ph)
	stinShot(ph, "fin49-month-tiles-phone")
}
