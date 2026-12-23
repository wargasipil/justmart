package browser

import (
	"context"
	"regexp"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	customerv1 "github.com/justmart/backend/gen/customer_iface/v1"
	financev1 "github.com/justmart/backend/gen/finance_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	posv1 "github.com/justmart/backend/gen/pos_iface/v1"
	purchasingv1 "github.com/justmart/backend/gen/purchasing_iface/v1"
)

// Money lookups of frontend_v2 (P7): the Kas & bank statement's links and
// filters, Rekap (the old Laporan keuangan), Analitik's cashier / product /
// customer filters with the refunds, and a cashier's longer periods.

// monWaitEntries waits until the account's ledger holds n entries (sales and
// supplier payments reach Keuangan through the event bus, a moment later).
func monWaitEntries(t *testing.T, s *Shop, accountID string, n int) {
	t.Helper()
	for i := 0; i < 100; i++ {
		res := rpc(s.As.Finance.ListAccountEntries(context.Background(), connect.NewRequest(&financev1.ListAccountEntriesRequest{
			AccountId: accountID, Limit: 100,
		}))).Must(t, "ListAccountEntries")
		if int(res.GetTotal()) >= n {
			return
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Fatalf("account %s never reached %d entries", accountID, n)
}

// monPaidPO is a restock order of p received in full and paid from acc.
func monPaidPO(t *testing.T, s *Shop, p *inventoryv1.Product, acc *financev1.FinancialAccount, m string) *purchasingv1.PurchaseOrder {
	t.Helper()
	ctx := context.Background()
	sup := s.Supplier(t, "MS"+m, "Pemasok Uang "+m)
	o := rpc(s.As.POs.CreatePurchaseOrder(ctx, connect.NewRequest(&purchasingv1.CreatePurchaseOrderRequest{
		SupplierId: sup.GetId(),
		Items:      []*purchasingv1.PurchaseOrderItemInput{{ProductId: p.GetId(), OrderedQty: 4, PackCostPrice: 10000}},
	}))).Must(t, "CreatePurchaseOrder").GetOrder()
	rpc(s.As.POs.SendPurchaseOrder(ctx, connect.NewRequest(&purchasingv1.SendPurchaseOrderRequest{Id: o.GetId()}))).Must(t, "SendPurchaseOrder")
	rpc(s.As.Receipts.CreateReceipt(ctx, connect.NewRequest(&purchasingv1.CreateReceiptRequest{
		PurchaseOrderId: o.GetId(),
		ReceivedAt:      time.Now().Format("2006-01-02"),
		Lines: []*purchasingv1.ReceiveLineInput{{
			PurchaseOrderItemId: o.GetItems()[0].GetId(), Qty: 4, UnitCostPrice: 10000, BatchNumber: "MP-" + m, ExpiryDate: "2099-12-31",
		}},
	}))).Must(t, "CreateReceipt")
	rpc(s.As.Payments.PayPurchase(ctx, connect.NewRequest(&purchasingv1.PayPurchaseRequest{
		PurchaseOrderId: o.GetId(), Amount: 40000, AccountId: acc.GetId(),
	}))).Must(t, "PayPurchase")
	return o
}

// monCsvCatch makes the page keep the CSV it hands the browser.
func monCsvCatch(p *san_e2e.Page) {
	p.Evaluate(`(() => {
		window.__monCsv = [];
		const make = URL.createObjectURL.bind(URL);
		URL.createObjectURL = (b) => { window.__monCsv.push(b); return make(b); };
		const click = HTMLAnchorElement.prototype.click;
		HTMLAnchorElement.prototype.click = function () { if (this.download) { window.__monFile = this.download; return; } return click.call(this); };
		return true;
	})()`, nil)
}

func monCsv(t *testing.T, p *san_e2e.Page) (name, text string) {
	t.Helper()
	var out struct{ Name, Text string }
	for i := 0; i < 30; i++ {
		p.Evaluate(`(async () => ({Name: window.__monFile || "", Text: window.__monCsv && window.__monCsv.length ? await window.__monCsv[0].text() : ""}))()`, &out)
		if out.Name != "" {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	return out.Name, out.Text
}

// acceptance: FIN-34
func TestV2Money_StatementLinksKindAndRange(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	ctx := context.Background()
	m := marker()
	kas := finAccount(t, s, financev1.AccountType_ACCOUNT_TYPE_CASH, "Kas Toko "+m, 1_000_000, 60*24*time.Hour)
	bank := finAccount(t, s, financev1.AccountType_ACCOUNT_TYPE_BANK, "Bank Uang "+m, 0, 0)
	finTakingsTo(t, s, kas)
	prod := s.Product(t, "MN-"+m, "Teh Uang "+m, "pcs", 12500)
	s.Stock(t, prod, "MN-L"+m, 50, 8000)
	sale := finCashSale(t, s, prod, 2) // 25 000 into Kas
	po := monPaidPO(t, s, prod, kas, m)  // 40 000 out of Kas
	rpc(s.As.Finance.TransferFunds(ctx, connect.NewRequest(&financev1.TransferFundsRequest{
		FromAccountId: kas.GetId(), ToAccountId: bank.GetId(), Amount: 100_000, Note: "Setor " + m,
	}))).Must(t, "TransferFunds")
	// Money the owner put in 45 days ago: before this month, inside a range.
	capitalNote := "Modal awal " + m
	rpc(s.As.Finance.RecordCapital(ctx, connect.NewRequest(&financev1.RecordCapitalRequest{
		AccountId: kas.GetId(), Direction: financev1.CapitalDirection_CAPITAL_DIRECTION_IN, Amount: 300_000,
		OccurredOn: time.Now().AddDate(0, 0, -45).Unix(), Note: capitalNote,
	}))).Must(t, "RecordCapital")
	monWaitEntries(t, s, kas.GetId(), 5) // opening, capital, sale, supplier payment, transfer

	p := s.OwnerPage(t)
	p.Goto("/cash-bank/" + kas.GetId() + "?tab=statement")
	list := p.TestID("statement-list")
	san_e2e.Expect(list).ToContainText(sale.GetSaleNo())
	// This month: the 45-day-old capital is not there.
	san_e2e.Expect(list.Text(capitalNote)).ToHaveCount(0)

	// The sale row is a link to the sale.
	list.Role("link", "Penjualan "+sale.GetSaleNo()).Click()
	p.ExpectURL(`/orders/` + regexp.QuoteMeta(sale.GetId()) + `$`)
	san_e2e.Expect(p.Text(sale.GetSaleNo()).First()).ToBeVisible()

	// The supplier payment's "..." opens its restock order.
	p.Goto("/cash-bank/" + kas.GetId() + "?tab=statement")
	p.Role("button", "Aksi untuk Bayar "+po.GetPoNo()).Click()
	p.Role("menuitem", "Buka PO "+po.GetPoNo()).Click()
	p.ExpectURL(`/purchasing/` + regexp.QuoteMeta(po.GetId()) + `$`)

	// The transfer leads to the other account.
	p.Goto("/cash-bank/" + kas.GetId() + "?tab=statement")
	p.TestID("statement-list").Role("link", "Pindah ke "+bank.GetName()).Click()
	p.ExpectURL(`/cash-bank/` + regexp.QuoteMeta(bank.GetId()) + `$`)

	// Jenis: Penjualan shows only the sale, as a chip, and the rail counts it.
	p.Goto("/cash-bank/" + kas.GetId() + "?tab=statement")
	list = p.TestID("statement-list")
	san_e2e.Expect(list).ToContainText(po.GetPoNo())
	p.TestID("filter").Click()
	p.Role("menuitemradio", "Penjualan").Click()
	san_e2e.Expect(p.TestID("filter-chips")).ToContainText("Jenis: Penjualan")
	san_e2e.Expect(list.Text(po.GetPoNo())).ToHaveCount(0)
	san_e2e.Expect(list).ToContainText(sale.GetSaleNo())
	san_e2e.Expect(p.TestID("tab-count-statement")).ToHaveText("1")
	stinShot(p, "fin34-statement-kind-desktop")
	p.Role("button", "Hapus filter Jenis: Penjualan").Click()
	san_e2e.Expect(list).ToContainText(po.GetPoNo())

	// A range over two months: the old capital shows with this month's rows.
	datePick(p, "statement-period", time.Now().AddDate(0, 0, -50), time.Now())
	san_e2e.Expect(list).ToContainText(capitalNote)
	san_e2e.Expect(list).ToContainText(sale.GetSaleNo())
	// Semua waktu: the opening balance 60 days ago too.
	p.TestID("statement-period").Click()
	p.TestID("statement-period-all").Click()
	san_e2e.Expect(list).ToContainText("Saldo awal")
	stinShot(p, "fin34-statement-all-desktop")

	// Phone: the link sits on the card; the filters fold into one sheet.
	ph := s.OwnerPage(t, Phone())
	ph.Goto("/cash-bank/" + kas.GetId() + "?tab=statement")
	san_e2e.Expect(ph.TestID("statement-list").Role("link", "Penjualan "+sale.GetSaleNo())).ToBeVisible()
	san_e2e.Expect(ph.TestID("filter-sheet-button")).ToBeVisible()
	NoSideScroll(t, ph)
	stinShot(ph, "fin34-statement-phone")
	ph.TestID("filter-sheet-button").Click()
	ph.TestID("statement-sheet-period-last3Months").Click()
	ph.Role("button", "/^Pemasukan lain$/").Click()
	ph.Press("Escape")
	san_e2e.Expect(ph.TestID("statement-list")).ToContainText("Tidak ada mutasi")
	san_e2e.Expect(ph.TestID("statement-list")).ToContainText("Pilih jenis lain atau hapus filter Jenis.")
}

// acceptance: FIN-35
func TestV2Money_RecapPerDayAndMonth(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	ctx := context.Background()
	m := marker()
	kas := finAccount(t, s, financev1.AccountType_ACCOUNT_TYPE_CASH, "Kas Rekap "+m, 500_000, 3*24*time.Hour)
	bank := finAccount(t, s, financev1.AccountType_ACCOUNT_TYPE_BANK, "Bank Rekap "+m, 0, 0)
	finTakingsTo(t, s, kas)
	prod := s.Product(t, "RK-"+m, "Kopi Rekap "+m, "pcs", 20000)
	s.Stock(t, prod, "RK-L"+m, 20, 12000)
	finCashSale(t, s, prod, 3) // 60 000 into Kas today
	rpc(s.As.Finance.TransferFunds(ctx, connect.NewRequest(&financev1.TransferFundsRequest{
		FromAccountId: kas.GetId(), ToAccountId: bank.GetId(), Amount: 200_000,
	}))).Must(t, "TransferFunds")
	monWaitEntries(t, s, kas.GetId(), 3)

	p := s.OwnerPage(t)
	p.Goto("/cash-bank")
	p.Role("button", "/^(Lainnya|Aksi lain|More)/").Click()
	p.Role("menuitem", "Rekap per hari").Click()
	p.ExpectURL(`/cash-bank/recap$`)
	san_e2e.Expect(p.Role("heading", "Rekap kas & bank")).ToBeVisible()
	tiles := p.TestID("recap-tiles")
	// Every account: opened with 500 000 three days ago (inside this month
	// unless the month just began), sold 60 000; the transfer moves money
	// between two accounts of the recap, so it nets to nothing.
	san_e2e.Expect(tiles).ToContainText("Saldo akhir")
	san_e2e.Expect(tiles).ToContainText(dashMoney(560_000))
	table := p.TestID("recap-table")
	san_e2e.Expect(table.CSS("th").Filter("Penjualan")).ToBeVisible()
	san_e2e.Expect(table.CSS("th").Filter("Pindah dana")).ToHaveCount(0)
	san_e2e.Expect(table).ToContainText("/" + rp(60_000) + "/")
	// Per akun: where each closed.
	acc := p.TestID("recap-accounts")
	san_e2e.Expect(acc.Role("row", "").Filter(kas.GetName())).ToContainText("/" + rp(360_000) + "/")
	san_e2e.Expect(acc.Role("row", "").Filter(bank.GetName())).ToContainText("/" + rp(200_000) + "/")

	// One account: Kas shows its transfer out.
	p.TestID("recap-account").Click()
	p.Role("menuitemradio", kas.GetName()).Click()
	san_e2e.Expect(table.CSS("th").Filter("Pindah dana")).ToBeVisible()
	san_e2e.Expect(table).ToContainText("/−" + rp(200_000) + "/")

	// Per month: one row for this month.
	p.TestID("recap-grain").Click()
	p.Role("menuitemradio", "Bulanan").Click()
	san_e2e.Expect(table.CSS("th").Filter("Bulan").First()).ToBeVisible()
	san_e2e.Expect(table).ToContainText(finMonthName(time.Now()))
	stinShot(p, "fin35-recap-desktop")

	// Ekspor CSV: every movement column, the Total row.
	monCsvCatch(p)
	p.Role("button", "Lainnya").Last().Click()
	p.Role("menuitem", "Ekspor CSV").Click()
	name, text := monCsv(t, p)
	if !strings.HasSuffix(name, ".csv") || !strings.Contains(text, "Pindah dana") || !strings.Contains(text, "Pajak") || !strings.Contains(text, "Total") {
		t.Fatalf("recap export: %q with %q", name, text)
	}

	// The account's own Rekap tab: Bank got the transfer.
	p.Goto("/cash-bank/" + bank.GetId() + "?tab=recap")
	san_e2e.Expect(p.TestID("recap-table")).ToContainText("/\\+" + rp(200_000) + "/")
	san_e2e.Expect(p.TestID("recap-accounts")).ToHaveCount(0)

	// The old Keuangan › Laporan link opens Rekap.
	p.Goto("/finance/report")
	p.ExpectURL(`/cash-bank/recap$`)

	// Phone: a card per day, the filters in one sheet, no side scroll.
	ph := s.OwnerPage(t, Phone())
	ph.Goto("/cash-bank/recap")
	san_e2e.Expect(ph.TestID("recap-tiles")).ToContainText("Saldo akhir")
	san_e2e.Expect(ph.TestID("filter-sheet-button")).ToBeVisible()
	// Only the days that moved, then the Total; the quiet days are counted.
	san_e2e.Expect(ph.TestID("recap-table").TestID("data-cards")).ToContainText("Total")
	if time.Now().Day() > 4 { // early in a month every day may have moved
		san_e2e.Expect(ph.TestID("recap-quiet")).ToContainText("hari tanpa mutasi tidak ditampilkan")
	}
	NoSideScroll(t, ph)
	stinShot(ph, "fin35-recap-phone")
}

// acceptance: ANA-11
func TestV2Money_AnalyticsFiltersAndRefunds(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	ctx := context.Background()
	m := marker()
	a := s.Product(t, "FA-"+m, "Obat Filter A "+m, "pcs", 10000)
	b := s.Product(t, "FB-"+m, "Obat Filter B "+m, "pcs", 30000)
	s.Stock(t, a, "FA-L"+m, 50, 6000)
	s.Stock(t, b, "FB-L"+m, 50, 20000)
	cust := rpc(s.As.Customers.CreateCustomer(ctx, connect.NewRequest(&customerv1.CreateCustomerRequest{Name: "Bu Filter " + m, Phone: "0812" + m}))).
		Must(t, "CreateCustomer").GetCustomer()
	u := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir Filter "+m)
	kc := s.Clients(s.Login(t, u.Email, u.Password))
	// The cashier sells 2 A to the customer (20 000).
	sale := rpc(kc.Sales.StartSale(ctx, connect.NewRequest(&posv1.StartSaleRequest{}))).Must(t, "StartSale").GetSale()
	rpc(kc.Sales.SetSaleCustomer(ctx, connect.NewRequest(&posv1.SetSaleCustomerRequest{SaleId: sale.GetId(), CustomerId: cust.GetId()}))).Must(t, "SetSaleCustomer")
	sale = rpc(kc.Sales.AddItem(ctx, connect.NewRequest(&posv1.AddItemRequest{SaleId: sale.GetId(), ProductId: a.GetId(), Qty: 2}))).Must(t, "AddItem").GetSale()
	rpc(kc.Sales.CompleteSale(ctx, connect.NewRequest(&posv1.CompleteSaleRequest{
		SaleId: sale.GetId(), PaymentSource: posv1.PaymentSource_PAYMENT_SOURCE_CASH, PaidAmount: sale.GetTotal(),
	}))).Must(t, "CompleteSale")
	// The owner sells 1 B (30 000) and 1 A (10 000), then refunds the A sale.
	dashSell(t, s.As, dashLine{b, 1})
	refunded := dashSell(t, s.As, dashLine{a, 1})
	rpc(s.As.Sales.RefundSale(ctx, connect.NewRequest(&posv1.RefundSaleRequest{SaleId: refunded.GetId(), Reason: "salah " + m, Restock: true}))).
		Must(t, "RefundSale")

	p := s.OwnerPage(t)
	p.Goto("/analytics")
	p.Role("button", "/^Periode: 14 hari terakhir/").Click()
	p.Role("menuitemradio", "Hari ini").Click()
	// The sales left after the refund (20 000 + 30 000), and the refund of
	// 10 000 on its own tile.
	san_e2e.Expect(p.TestID("tile-sales")).ToContainText(dashMoney(50_000))
	san_e2e.Expect(p.TestID("tile-refunds")).ToContainText(dashMoney(10_000))
	san_e2e.Expect(p.TestID("tile-refunds")).ToContainText("1 penjualan di-refund")

	// Kasir: only the cashier's sale.
	p.TestID("ana-filter").Click()
	choose(p.TestID("filter-user"), "Kasir Filter "+m)
	p.ExpectURL(`[?&]user=` + regexp.QuoteMeta(u.ID))
	san_e2e.Expect(p.TestID("tile-sales")).ToContainText(dashMoney(20_000))
	san_e2e.Expect(p.TestID("tile-refunds")).ToContainText(dashMoney(0))
	san_e2e.Expect(p.TestID("chip-user")).ToContainText("Kasir: Kasir Filter " + m)

	// Produk B (with the cashier cleared): its lines, refunds not narrowed.
	choose(p.TestID("filter-user"), "Semua kasir")
	p.TestID("filter-product").Fill("Obat Filter B " + m)
	p.TestID("filter-product-option").First().Click()
	p.Press("Escape")
	san_e2e.Expect(p.TestID("chip-product")).ToContainText("Obat Filter B " + m)
	san_e2e.Expect(p.TestID("tile-sales")).ToContainText(dashMoney(30_000))
	san_e2e.Expect(p.TestID("tile-refunds")).ToContainText("—")
	san_e2e.Expect(p.TestID("limit-product")).ToBeVisible()
	stinShot(p, "ana11-product-filter-desktop")

	// Pelanggan clears the product (no metric answers both).
	p.TestID("ana-filter").Click()
	p.TestID("filter-customer").Fill("Bu Filter " + m)
	p.TestID("filter-customer-option").First().Click()
	p.Press("Escape")
	san_e2e.Expect(p.TestID("chip-customer")).ToContainText("Bu Filter " + m)
	san_e2e.Expect(p.TestID("chip-product")).ToHaveCount(0)
	san_e2e.Expect(p.TestID("tile-sales")).ToContainText(dashMoney(20_000))
	san_e2e.Expect(p.TestID("limit-customer")).ToBeVisible()
	// Produk cannot be narrowed by a customer: the view says so.
	p.Role("tab", "Produk").Click()
	san_e2e.Expect(p.TestID("products-unavailable")).ToBeVisible()
	p.TestID("clear-customer").Click()
	san_e2e.Expect(p.TestID("analytics-table")).ToContainText("Obat Filter A " + m)

	// Pengguna: the refunds column per cashier.
	p.Role("tab", "Pengguna").Click()
	san_e2e.Expect(p.TestID("analytics-table").CSS("th").Filter("Refund")).ToBeVisible()

	// Phone: a filter button beside the period; the chip on the page.
	ph := s.OwnerPage(t, Phone())
	ph.Goto("/analytics?user=" + u.ID)
	san_e2e.Expect(ph.TestID("chip-user")).ToContainText("Kasir Filter " + m)
	ph.TestID("phone-filter").Click()
	san_e2e.Expect(ph.TestID("filter-sheet")).ToBeVisible()
	san_e2e.Expect(ph.TestID("filter-sheet").TestID("filter-user-trigger")).ToHaveText("Kasir Filter " + m)
	ph.Press("Escape")
	NoSideScroll(t, ph)
	stinShot(ph, "ana11-phone")
}

// acceptance: DASH-12
func TestV2Money_CashierLongerPeriods(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	a := s.Product(t, "DL-"+m, "Obat Panjang "+m, "pcs", 12500)
	s.Stock(t, a, "DL-L"+m, 50, 8000)
	u := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir Panjang "+m)
	tok := s.Login(t, u.Email, u.Password)
	dashSell(t, s.Clients(tok), dashLine{a, 2}) // 25 000, theirs
	dashSell(t, s.As, dashLine{a, 4})           // the owner's

	p := s.Page(t, tok, s.MainWarehouse)
	p.Goto("/")
	tiles := p.TestID("cashier-tiles").CSS(`[data-testid="stat"]`)
	p.Role("button", "/^Periode: Hari ini$/").Click()
	p.Role("menuitemradio", "Tahun ini").Click()
	p.ExpectURL(`[?&]period=year`)
	san_e2e.Expect(tiles.Filter("Penjualan saya tahun ini")).ToContainText(dashMoney(25000))
	san_e2e.Expect(p.Role("heading", "Penjualan saya per bulan")).ToBeVisible()
	var months [][]string
	for i := 0; i < 50; i++ {
		if months = dashChartRows(t, p, "shift-chart"); len(months) == int(time.Now().Month()) {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	if len(months) != int(time.Now().Month()) || !strings.Contains(months[len(months)-1][1], "25") {
		t.Fatalf("yearly chart rows %v: want one per month so far, this month at Rp 25 rb", months)
	}

	p.Role("button", "/^Periode: Tahun ini$/").Click()
	p.Role("menuitemradio", "90 hari terakhir").Click()
	san_e2e.Expect(tiles.Filter("Penjualan saya 90 hari terakhir")).ToContainText(dashMoney(25000))
	san_e2e.Expect(p.Role("heading", "Penjualan saya per minggu")).ToBeVisible()

	p.Role("button", "/^Periode: 90 hari terakhir$/").Click()
	p.Role("menuitemradio", "Bulan lalu").Click()
	san_e2e.Expect(tiles.Filter("Penjualan saya bulan lalu")).ToContainText(dashMoney(0))
	stinShot(p, "dash12-cashier-lastmonth-desktop")

	// The owner's dashboard keeps its three choices.
	op := s.OwnerPage(t)
	op.Goto("/?period=year")
	san_e2e.Expect(op.Role("button", "/^Periode: Hari ini$/")).ToBeVisible()
	op.Role("button", "/^Periode: Hari ini$/").Click()
	san_e2e.Expect(op.Role("menuitemradio", "Tahun ini")).ToHaveCount(0)

	ph := s.Page(t, tok, s.MainWarehouse, Phone())
	ph.Goto("/?period=last90")
	san_e2e.Expect(ph.Role("heading", "Penjualan saya per minggu")).ToBeVisible()
	NoSideScroll(t, ph)
	stinShot(ph, "dash12-cashier-phone")
}
