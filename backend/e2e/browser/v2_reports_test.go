package browser

import (
	"context"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	financev1 "github.com/justmart/backend/gen/finance_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	posv1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// Laporan screens of frontend_v2: the SAK EMKM statements (/reports/...),
// Aset tetap (/reports/fixed-assets) and Pajak (/reports/tax).

// finSakNote is the accountant line under every statement and on its paper copy.
const finSakNote = "Disusun mengikuti format SAK EMKM; tinjau bersama akuntan sebelum dipakai resmi."

// finMonths are the Indonesian month names the screens print.
var finMonths = [...]string{"Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"}

// finMonthName is "Desember 2026" of t's month.
func finMonthName(t time.Time) string { return finMonths[t.Month()-1] + " " + t.Format("2006") }

// finCashSale sells qty base units of p for cash in MAIN, completed now.
func finCashSale(t *testing.T, s *Shop, p *inventoryv1.Product, qty int32) *posv1.Sale {
	t.Helper()
	ctx := context.Background()
	sale := rpc(s.As.Sales.StartSale(ctx, connect.NewRequest(&posv1.StartSaleRequest{}))).Must(t, "StartSale").GetSale()
	sale = rpc(s.As.Sales.AddItem(ctx, connect.NewRequest(&posv1.AddItemRequest{
		SaleId: sale.GetId(), ProductId: p.GetId(), Qty: qty,
	}))).Must(t, "AddItem").GetSale()
	return rpc(s.As.Sales.CompleteSale(ctx, connect.NewRequest(&posv1.CompleteSaleRequest{
		SaleId: sale.GetId(), PaymentSource: posv1.PaymentSource_PAYMENT_SOURCE_CASH, PaidAmount: sale.GetTotal(),
	}))).Must(t, "CompleteSale").GetSale()
}

// finTakingsTo makes acc the MAIN warehouse's cash and non-cash sales account.
func finTakingsTo(t *testing.T, s *Shop, acc *financev1.FinancialAccount) {
	t.Helper()
	rpc(s.As.Finance.SetWarehouseAccounts(context.Background(), connect.NewRequest(&financev1.SetWarehouseAccountsRequest{
		WarehouseId: s.MainWarehouse, CashAccountId: acc.GetId(), NonCashAccountId: acc.GetId(),
	}))).Must(t, "SetWarehouseAccounts")
}

// finStatementsNow are this month's statements over the API.
func finStatementsNow(t *testing.T, s *Shop) *financev1.GetFinancialStatementsResponse {
	t.Helper()
	now := time.Now()
	from := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local)
	return rpc(s.As.Statements.GetFinancialStatements(context.Background(), connect.NewRequest(&financev1.GetFinancialStatementsRequest{
		FromUnix: from.Unix(), ToUnix: from.AddDate(0, 1, 0).Unix(),
	}))).Must(t, "GetFinancialStatements")
}

// finStubPrint replaces window.print with a recorder of the text the kit marks
// as the print target (the paper copy) at the moment of printing: headless
// Chrome has no print dialog to look at.
func finStubPrint(p *san_e2e.Page) {
	var ok bool
	p.Evaluate(`(() => { window.__finPrints = []; window.print = () => {
		const el = document.querySelector('[data-san-print-target]');
		window.__finPrints.push(el ? el.textContent : '');
	}; return true; })()`, &ok)
}

// finPrinted returns what the recorded window.print calls printed.
func finPrinted(t *testing.T, p *san_e2e.Page) []string {
	t.Helper()
	var out []string
	for i := 0; i < 20; i++ {
		p.Evaluate(`window.__finPrints || []`, &out)
		if len(out) > 0 {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	return out
}

// finStatement is one statement page and lines it must show.
type finStatement struct {
	path, title, heading string
	lines                []string
}

// acceptance: RPT-26
func TestV2Fin_StatementsOnDesktopAndPhone(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	ctx := context.Background()
	m := marker()
	now := time.Now()

	// A shop with sales, a fixed asset and PPh Final, and a letterhead.
	kas := finAccount(t, s, financev1.AccountType_ACCOUNT_TYPE_CASH, "Kas Toko "+m, 10_000_000, 0)
	finTakingsTo(t, s, kas)
	prod := s.Product(t, "RPT"+m, "Vitamin C "+m, "pcs", 100_000)
	s.Stock(t, prod, "B"+m, 50, 60_000)
	finCashSale(t, s, prod, 3)
	rpc(s.As.Finance.CreateFixedAsset(ctx, connect.NewRequest(&financev1.CreateFixedAssetRequest{
		Name: "Kulkas obat " + m, Category: "Peralatan", PurchaseDate: now.Format(time.DateOnly),
		Cost: 2_400_000, UsefulLifeMonths: 24, AccountId: kas.GetId(),
	}))).Must(t, "CreateFixedAsset")
	address, npwp, signer := "Jl. Melati 9, Bandung "+m, "01.234.567.8-901.000", "Budi Santoso "+m
	rpc(s.As.Statements.SetStatementSettings(ctx, connect.NewRequest(&financev1.SetStatementSettingsRequest{
		Settings: &financev1.StatementSettings{
			PphFinalEnabled: true, PphFinalRateBp: 50, PphFinalStartMonth: now.Format("2006-01"),
			Npwp: npwp, Address: address, SignerName: signer, SignerTitle: "Pemilik",
		},
	}))).Must(t, "SetStatementSettings")

	st := finStatementsNow(t, s)
	if !st.GetBalance().GetBalanced() || st.GetIncome().GetIncomeTax() <= 0 || st.GetIncome().GetDepreciation() <= 0 ||
		st.GetCashFlow().GetFixedAssetsBought() != 2_400_000 {
		t.Fatalf("seeded statements: balanced=%v tax=%d depreciation=%d assets bought=%d",
			st.GetBalance().GetBalanced(), st.GetIncome().GetIncomeTax(), st.GetIncome().GetDepreciation(), st.GetCashFlow().GetFixedAssetsBought())
	}

	pages := []finStatement{
		{"/reports/balance-sheet", "Posisi keuangan", "Laporan Posisi Keuangan", []string{"/^Seimbang: aset = liabilitas \\+ ekuitas/", "/^Akumulasi penyusutan/", "/^Utang pajak/"}},
		{"/reports/profit-loss", "Laba rugi", "Laporan Laba Rugi", []string{"/^Penjualan barang/", "/^Beban penyusutan/", "/^Beban pajak penghasilan/"}},
		{"/reports/cash-flow", "Arus kas", "Laporan Arus Kas", []string{"/^Pembelian aset tetap/", "/^Kas akhir periode/"}},
		{"/reports/equity", "Perubahan ekuitas", "Laporan Perubahan Ekuitas", []string{"/^Laba \\(rugi\\) bersih/", "/^Ekuitas akhir periode/"}},
		{"/reports/notes", "Catatan (CaLK)", "Catatan atas Laporan Keuangan", []string{"/PPh Final UMKM menurut PP 55\\/2022/", "/^Kulkas obat|Peralatan/"}},
	}
	query := "?kind=month&date=" + now.Format(time.DateOnly)

	check := func(p *san_e2e.Page, phone bool) {
		t.Helper()
		for _, pg := range pages {
			p.Goto(pg.path + query)
			san_e2e.Expect(p.Role("heading", pg.title).First()).ToBeVisible()
			san_e2e.Expect(p.Text(pg.heading).First()).ToBeVisible()
			for _, l := range pg.lines {
				san_e2e.Expect(p.Text(l).First()).ToBeVisible()
			}
			san_e2e.Expect(p.Text(finSakNote).First()).ToBeVisible()
			if phone {
				NoSideScroll(t, p)
			}

			// Download PDF prints the paper copy: letterhead, the statement,
			// the accountant line and the signature.
			finStubPrint(p)
			if phone {
				p.Role("button", "Unduh PDF").First().Click()
			} else {
				p.TestID("statement-pdf").Click()
			}
			printed := finPrinted(t, p)
			if len(printed) != 1 {
				t.Fatalf("%s (phone=%v): Unduh PDF called window.print %d times", pg.path, phone, len(printed))
			}
			for _, want := range []string{pg.heading, address, "NPWP " + npwp, finSakNote, "Pemilik", signer, "Draf"} {
				if !strings.Contains(printed[0], want) {
					t.Fatalf("%s (phone=%v): the printed copy lacks %q:\n%s", pg.path, phone, want, printed[0])
				}
			}
		}
	}

	check(s.OwnerPage(t), false)
	check(s.OwnerPage(t, Phone()), true)
}

// acceptance: RPT-27
func TestV2Fin_AddThenDisposeFixedAsset(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	kas := finAccount(t, s, financev1.AccountType_ACCOUNT_TYPE_CASH, "Kas Toko "+m, 10_000_000, 0)
	name := "Kulkas obat " + m

	p := s.OwnerPage(t)
	p.Goto("/reports/fixed-assets")
	p.Role("button", "Tambah aset").First().Click()
	dlg := p.Role("dialog", "Tambah aset tetap")
	san_e2e.Expect(dlg).ToBeVisible()
	dlg.Label("/^Nama aset/").Fill(name)
	dlg.Label("/^Kelompok/").Fill("Peralatan")
	dlg.Label("Harga perolehan").Fill("2400000")
	dlg.Label("/^Umur manfaat/").Fill("24")
	san_e2e.Expect(dlg.TestID("asset-preview")).ToContainText("/100[.,]000/")
	san_e2e.Expect(dlg.Role("button", "Akun kas/bank")).ToHaveAttr("aria-pressed", "true")
	dlg.Text("Pilih akun").Click()
	p.Role("option", "/"+kas.GetName()+"/").Click()
	dlg.Role("button", "Simpan").Click()
	san_e2e.Expect(p.Text(name + " ditambahkan").First()).ToBeVisible()

	row := p.Role("row", "").Filter(name)
	san_e2e.Expect(row).ToHaveCount(1)
	san_e2e.Expect(row).ToContainText("Dipakai")
	san_e2e.Expect(row).ToContainText("/" + rp(2_400_000) + "/")
	if b := finBalance(t, s, kas.GetId()); b != 7_600_000 {
		t.Fatalf("Kas after buying the asset = %d, want 7600000", b)
	}

	// Dispose of it: sold for Rp 1.000.000 into Kas.
	p.Role("button", "Tindakan untuk "+name).Click()
	p.Role("menuitem", "Lepas aset").Click()
	dd := p.Role("dialog", "Lepas aset: "+name)
	san_e2e.Expect(dd).ToBeVisible()
	dd.Label("Uang diterima").Fill("1000000")
	dd.Text("Pilih akun").Click()
	p.Role("option", "/"+kas.GetName()+"/").Click()
	dd.Role("button", "Lepas aset").Click()
	sure := p.Role("alertdialog", "")
	san_e2e.Expect(sure).ToBeVisible()
	sure.Role("button", "Lepas aset").Click()
	san_e2e.Expect(p.Text(name + " dilepas").First()).ToBeVisible()

	// The list: gone from the in-use list, shown as Dilepas with the filter.
	san_e2e.Expect(p.Role("row", "").Filter(name)).ToHaveCount(0)
	p.Text("Tampilkan yang dilepas").Click()
	row = p.Role("row", "").Filter(name)
	san_e2e.Expect(row).ToHaveCount(1)
	san_e2e.Expect(row).ToContainText("/Dilepas/")

	// The account: the purchase and the disposal money on Kas.
	if b := finBalance(t, s, kas.GetId()); b != 8_600_000 {
		t.Fatalf("Kas after disposing of the asset = %d, want 8600000", b)
	}
	p.Goto("/cash-bank/" + kas.GetId() + "?tab=statement")
	san_e2e.Expect(p.Role("row", "").Filter("Beli aset tetap")).ToContainText("/" + rp(2_400_000) + "/")
	san_e2e.Expect(p.Role("row", "").Filter("Pelepasan aset tetap")).ToContainText("/" + rp(1_000_000) + "/")

	// The statements: bought and sold in Arus kas, the loss in Laba rugi.
	st := finStatementsNow(t, s)
	if st.GetCashFlow().GetFixedAssetsBought() != 2_400_000 || st.GetCashFlow().GetFixedAssetsSold() != 1_000_000 ||
		st.GetIncome().GetAssetDisposalGain() >= 0 || st.GetBalance().GetFixedAssetsCost() != 0 {
		t.Fatalf("statements: bought=%d sold=%d disposal gain=%d fixed cost=%d", st.GetCashFlow().GetFixedAssetsBought(),
			st.GetCashFlow().GetFixedAssetsSold(), st.GetIncome().GetAssetDisposalGain(), st.GetBalance().GetFixedAssetsCost())
	}
	query := "?kind=month&compare=0&date=" + time.Now().Format(time.DateOnly)
	p.Goto("/reports/cash-flow" + query)
	san_e2e.Expect(p.Role("row", "").Filter("Pembelian aset tetap")).ToContainText("/" + rp(2_400_000) + "/")
	san_e2e.Expect(p.Role("row", "").Filter("Penjualan aset tetap")).ToContainText("/" + rp(1_000_000) + "/")
	p.Goto("/reports/profit-loss" + query)
	san_e2e.Expect(p.Role("row", "").Filter("Laba (rugi) pelepasan aset tetap")).ToContainText("/" + rp(-st.GetIncome().GetAssetDisposalGain()) + "/")
}

// acceptance: RPT-28
func TestV2Fin_PphFinalOnThenPayTheMonth(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	now := time.Now()
	kas := finAccount(t, s, financev1.AccountType_ACCOUNT_TYPE_CASH, "Kas Toko "+m, 5_000_000, 0)
	finTakingsTo(t, s, kas)
	prod := s.Product(t, "TAX"+m, "Masker "+m, "pcs", 100_000)
	s.Stock(t, prod, "B"+m, 20, 50_000)
	sale := finCashSale(t, s, prod, 2)
	tax := sale.GetTotal() * 50 / 10_000 // 0,5% of this month's turnover
	month := finMonthName(now)

	p := s.OwnerPage(t)
	p.Goto("/reports/tax")
	san_e2e.Expect(p.Text("PPh Final belum diterapkan")).ToBeVisible()
	p.Role("button", "Atur PPh Final").First().Click()
	dlg := p.Role("dialog", "Pengaturan pajak")
	san_e2e.Expect(dlg).ToBeVisible()
	dlg.Text("Terapkan PPh Final UMKM").Click()
	dlg.Label("Omzet bebas pajak per tahun").Fill("0")
	dlg.Role("button", "Simpan").Click()
	san_e2e.Expect(p.Text("Pengaturan pajak disimpan").First()).ToBeVisible()

	// The month shows its turnover and tax, still owed.
	row := p.Role("row", "").Filter(month)
	san_e2e.Expect(row).ToHaveCount(1)
	san_e2e.Expect(row).ToContainText("/" + rp(sale.GetTotal()) + "/")
	san_e2e.Expect(row).ToContainText("/" + rp(tax) + "/")
	san_e2e.Expect(row.Text("Lunas")).ToHaveCount(0)

	// Pay it from Kas.
	row.Role("button", "Bayar PPh "+month).Click()
	pay := p.Role("dialog", "Bayar PPh Final "+month)
	san_e2e.Expect(pay).ToBeVisible()
	pay.Text("Pilih akun").Click()
	p.Role("option", "/"+kas.GetName()+"/").Click()
	pay.Role("button", "Catat setoran").Click()
	san_e2e.Expect(p.Text("/^Setoran PPh " + month + " sebesar .*dicatat$/").First()).ToBeVisible()
	san_e2e.Expect(p.Role("row", "").Filter(month).Text("Lunas")).ToBeVisible()

	// Kas shows the payment.
	p.Goto("/cash-bank/" + kas.GetId() + "?tab=statement")
	san_e2e.Expect(p.Role("row", "").Filter("Setoran pajak (PPh Final)")).ToContainText("/" + rp(tax) + "/")
	es := rpc(s.As.Finance.ListAccountEntries(context.Background(), connect.NewRequest(&financev1.ListAccountEntriesRequest{
		AccountId: kas.GetId(), Limit: 50, Kinds: []financev1.EntryKind{financev1.EntryKind_ENTRY_KIND_TAX_PAYMENT},
	}))).Must(t, "ListAccountEntries").GetEntries()
	if len(es) != 1 || es[0].GetAmount() != -tax {
		t.Fatalf("want one tax payment of -%d on Kas, got %v", tax, es)
	}
}
