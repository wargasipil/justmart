package browser

import (
	"context"
	"fmt"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	financev1 "github.com/justmart/backend/gen/finance_iface/v1"
)

// Keuangan screens of frontend_v2: Kas & bank (/cash-bank) and the books
// closing in the statements header (/reports/...).

// finAccount creates a money account with an opening balance (openedAgo before
// now; 0 = now).
func finAccount(t *testing.T, s *Shop, typ financev1.AccountType, name string, opening int64, openedAgo time.Duration) *financev1.FinancialAccount {
	t.Helper()
	req := &financev1.CreateAccountRequest{Type: typ, Name: name, OpeningBalance: opening}
	if typ != financev1.AccountType_ACCOUNT_TYPE_CASH {
		req.Provider, req.AccountNumber, req.HolderName = "Bank Nusantara", "1234567890", "Toko E2E"
	}
	if openedAgo > 0 {
		req.OpeningOn = time.Now().Add(-openedAgo).Unix()
	}
	return rpc(s.As.Finance.CreateAccount(context.Background(), connect.NewRequest(req))).Must(t, "CreateAccount").GetAccount()
}

// finBalance is the account's balance over the API.
func finBalance(t *testing.T, s *Shop, id string) int64 {
	t.Helper()
	return rpc(s.As.Finance.GetAccount(context.Background(),
		connect.NewRequest(&financev1.GetAccountRequest{Id: id}))).Must(t, "GetAccount").GetAccount().GetBalance()
}

// finDayText is d as the kit's date field takes it typed ("8/12/2026").
func finDayText(d time.Time) string {
	return fmt.Sprintf("%d/%d/%d", d.Day(), int(d.Month()), d.Year())
}

// acceptance: FIN-26
func TestV2Fin_RecordExpenseThenCancelIt(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	ctx := context.Background()
	m := marker()
	acc := finAccount(t, s, financev1.AccountType_ACCOUNT_TYPE_CASH, "Kas Toko "+m, 1_000_000, 0)
	cat := rpc(s.As.Finance.CreateFinanceCategory(ctx, connect.NewRequest(&financev1.CreateFinanceCategoryRequest{
		Kind: financev1.CategoryKind_CATEGORY_KIND_EXPENSE, Name: "Listrik " + m,
	}))).Must(t, "CreateFinanceCategory").GetCategory()
	note := "Token listrik " + m

	p := s.OwnerPage(t)
	p.Goto("/cash-bank/" + acc.GetId())
	san_e2e.Expect(p.Role("heading", acc.GetName()).First()).ToBeVisible()

	// Catat pengeluaran: Catat transaksi opens on Keluar for this account.
	p.Role("button", "Catat transaksi").First().Click()
	dlg := p.Role("dialog", "Catat transaksi")
	san_e2e.Expect(dlg).ToBeVisible()
	san_e2e.Expect(dlg.Role("button", "Keluar")).ToHaveAttr("aria-pressed", "true")
	dlg.Label("/^Jumlah/").Fill("150000")
	dlg.Label("Kategori").SelectOption(cat.GetName())
	dlg.Placeholder("Tagihan PLN November").Fill(note)
	dlg.Role("button", "Simpan").Click()
	san_e2e.Expect(p.Text("/150[.,]000 dicatat di " + acc.GetName() + "/").First()).ToBeVisible()
	if b := finBalance(t, s, acc.GetId()); b != 850_000 {
		t.Fatalf("balance after the expense = %d, want 850000", b)
	}

	// Batalkan transaksi on that row of the statement.
	p.Goto("/cash-bank/" + acc.GetId() + "?tab=statement")
	p.Role("button", "Aksi untuk "+note).Click()
	p.Role("menuitem", "Batalkan transaksi").Click()
	rd := p.Role("dialog", "Batalkan transaksi?")
	san_e2e.Expect(rd).ToBeVisible()
	rd.Placeholder("Misalnya: salah catat jumlah").Fill("Salah catat " + m)
	rd.Role("button", "Batalkan transaksi").Click()
	san_e2e.Expect(p.Text(note + " dibatalkan").First()).ToBeVisible()

	// Both rows stay: the expense marked Dibatalkan, and its Pembatalan row
	// with the balance back at the start.
	cancelled := p.Role("row", "").Filter("Dibatalkan")
	san_e2e.Expect(cancelled).ToHaveCount(1)
	san_e2e.Expect(cancelled).ToContainText(note)
	// The cancellation reads "Pembatalan <category>", its reason under it.
	reversal := p.Role("row", "").Filter("Pembatalan " + cat.GetName())
	san_e2e.Expect(reversal).ToHaveCount(1)
	san_e2e.Expect(reversal).ToContainText("Salah catat " + m)
	san_e2e.Expect(reversal).ToContainText("/" + rp(1_000_000) + "/")

	if b := finBalance(t, s, acc.GetId()); b != 1_000_000 {
		t.Fatalf("balance after cancelling = %d, want 1000000", b)
	}
	es := rpc(s.As.Finance.ListAccountEntries(ctx, connect.NewRequest(&financev1.ListAccountEntriesRequest{
		AccountId: acc.GetId(), Limit: 50,
	}))).Must(t, "ListAccountEntries")
	var expense, rev *financev1.AccountEntry
	for _, e := range es.GetEntries() {
		if e.GetKind() == financev1.EntryKind_ENTRY_KIND_EXPENSE {
			if e.GetReversalOfId() != "" {
				rev = e
			} else {
				expense = e
			}
		}
	}
	if expense == nil || rev == nil || expense.GetReversedById() != rev.GetId() || rev.GetAmount() != 150_000 {
		t.Fatalf("want the expense and its reversal on the ledger, got %v", es.GetEntries())
	}
}

// acceptance: FIN-27
func TestV2Fin_ReconcileBankAsOfPastDate(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	acc := finAccount(t, s, financev1.AccountType_ACCOUNT_TYPE_BANK, "Bank Nusantara "+m, 5_000_000, 30*24*time.Hour)
	day := time.Now().AddDate(0, 0, -7)
	reason := "Biaya admin " + m

	p := s.OwnerPage(t)
	p.Goto("/cash-bank/" + acc.GetId() + "?tab=reconcile")
	date := p.Role("combobox", "Tanggal rekening koran")
	date.Fill(finDayText(day))
	date.Press("Enter")
	p.Label("Saldo menurut bank").Fill("4950000")
	// The app's balance as of that day and the difference.
	san_e2e.Expect(p.Text("Per akhir tanggal itu")).ToBeVisible()
	p.Placeholder("Misalnya: biaya admin bulan ini").Fill(reason)
	p.Role("button", "Simpan pencocokan").Click()
	san_e2e.Expect(p.Text("/dicocokkan; selisih .*50[.,]000 hanya dicatat/").First()).ToBeVisible()

	// The history lists the check with its difference.
	hist := p.Role("region", "Pencocokan sebelumnya")
	row := hist.Role("row", "").Filter(reason)
	san_e2e.Expect(row).ToHaveCount(1)
	san_e2e.Expect(row).ToContainText("/Menurut bank " + rp(4_950_000) + "/")
	san_e2e.Expect(row).ToContainText("/Aplikasi " + rp(5_000_000) + "/")
	san_e2e.Expect(row).ToContainText("/50[.,]000/")
	san_e2e.Expect(row).ToContainText("Hanya dicatat")

	r := rpc(s.As.Finance.ListReconciliations(context.Background(), connect.NewRequest(&financev1.ListReconciliationsRequest{
		AccountId: acc.GetId(), Limit: 10,
	}))).Must(t, "ListReconciliations").GetReconciliations()
	if len(r) != 1 {
		t.Fatalf("want 1 reconciliation, got %d", len(r))
	}
	got := time.Unix(r[0].GetStatementAt(), 0).Format(time.DateOnly)
	if got != day.Format(time.DateOnly) || r[0].GetDifference() != -50_000 || r[0].GetBooked() {
		t.Fatalf("reconciliation = day %s diff %d booked %v, want day %s diff -50000 not booked",
			got, r[0].GetDifference(), r[0].GetBooked(), day.Format(time.DateOnly))
	}
	if b := finBalance(t, s, acc.GetId()); b != 5_000_000 {
		t.Fatalf("a recorded-only difference moved the balance to %d", b)
	}
}

// acceptance: FIN-28
func TestV2Fin_CloseBooksThenReopenWithReason(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	ctx := context.Background()
	now := time.Now()
	start := time.Date(now.Year(), now.Month()-1, 1, 0, 0, 0, 0, time.Local) // last month
	end := start.AddDate(0, 1, -1)
	reason := "Pengeluaran belum dicatat " + marker()

	p := s.OwnerPage(t)
	p.Goto("/reports/balance-sheet?kind=month&date=" + start.Format(time.DateOnly))
	san_e2e.Expect(p.Text("Laporan Posisi Keuangan").First()).ToBeVisible()
	san_e2e.Expect(p.TestID("statement-final")).ToBeHidden()

	// Tutup buku for last month.
	p.TestID("statement-more").Click()
	p.Role("menuitem", "Tutup buku").Click()
	confirm := p.Role("alertdialog", "")
	san_e2e.Expect(confirm).ToBeVisible()
	confirm.Role("button", "Tutup buku").Click()
	san_e2e.Expect(p.Text("/^Buku ditutup sampai/").First()).ToBeVisible()
	san_e2e.Expect(p.TestID("statement-final")).ToBeVisible()
	b := rpc(s.As.Finance.GetBooks(ctx, connect.NewRequest(&financev1.GetBooksRequest{}))).Must(t, "GetBooks")
	if b.GetClosedThrough() != end.Format(time.DateOnly) {
		t.Fatalf("closed through %q, want %s", b.GetClosedThrough(), end.Format(time.DateOnly))
	}

	// Buka kembali with a reason.
	p.TestID("statement-more").Click()
	p.Role("menuitem", "Buka kembali periode").Click()
	ask := p.Role("alertdialog", "")
	san_e2e.Expect(ask).ToBeVisible()
	ask.Role("button", "Buka kembali").Click()
	dlg := p.Role("dialog", "Kenapa buku dibuka kembali?")
	san_e2e.Expect(dlg).ToBeVisible()
	dlg.Label("/^Alasan/").Fill(reason)
	dlg.Role("button", "Buka kembali").Click()
	san_e2e.Expect(p.Text("/^Buku dibuka kembali mulai/").First()).ToBeVisible()
	san_e2e.Expect(p.TestID("statement-final")).ToBeHidden()

	b = rpc(s.As.Finance.GetBooks(ctx, connect.NewRequest(&financev1.GetBooksRequest{}))).Must(t, "GetBooks")
	if want := start.AddDate(0, 0, -1).Format(time.DateOnly); b.GetClosedThrough() != want {
		t.Fatalf("after reopening closed through %q, want %s", b.GetClosedThrough(), want)
	}
	cl := rpc(s.As.Finance.ListBookClosings(ctx, connect.NewRequest(&financev1.ListBookClosingsRequest{Limit: 10}))).Must(t, "ListBookClosings").GetClosings()
	if len(cl) != 2 || !cl[0].GetReopen() || cl[0].GetReason() != reason {
		t.Fatalf("want a close then a reopen with the reason, got %v", cl)
	}
}
