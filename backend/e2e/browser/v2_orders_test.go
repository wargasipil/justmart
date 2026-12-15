package browser

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	financev1 "github.com/justmart/backend/gen/finance_iface/v1"
	posv1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// Pesanan (/orders, its detail page) and the customer page's Piutang tab.

// acceptance: ORD-7
func TestV2Sell_OrdersListDetailPrintRefund(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	teh := s.Product(t, "TH"+m, "Teh Botol "+m, "botol", 5000)
	s.Stock(t, teh, "LT"+m, 30, 3000)
	one := sellCashSale(t, s, 1, teh) // 5.000
	two := sellCashSale(t, s, 2, teh) // 10.000
	if one.GetSaleNo() == "" || two.GetSaleNo() == "" {
		t.Fatal("seeded sales have no number")
	}

	p := s.OwnerPage(t)
	p.Goto("/orders")

	// Today: the tiles and the chips count both sales.
	tiles := p.TestID("order-tiles")
	san_e2e.Expect(tiles).ToContainText("/Transaksi hari ini\\s*2\\b/")
	san_e2e.Expect(tiles).ToContainText("/Pendapatan hari ini\\s*Rp\\s*" + rp(15000) + "/")
	san_e2e.Expect(tiles).ToContainText("/Item terjual\\s*3\\b/")
	san_e2e.Expect(p.Role("radio", "/^Semua\\s*2$/")).ToBeVisible()
	san_e2e.Expect(p.Role("radio", "/^Selesai\\s*2$/")).ToBeVisible()
	san_e2e.Expect(p.Role("row", "").Filter(one.GetSaleNo())).ToBeVisible()
	san_e2e.Expect(p.Role("row", "").Filter(two.GetSaleNo())).ToBeVisible()

	// Yesterday: nothing; the tiles and chips follow the period.
	p.Role("button", "Periode: Hari ini").Click()
	p.Role("menuitemradio", "Kemarin").Click()
	san_e2e.Expect(tiles).ToContainText("/Transaksi\\s*0\\b/")
	san_e2e.Expect(p.Role("radio", "/^Semua\\s*0$/")).ToBeVisible()
	san_e2e.Expect(p.Text("/^(Tidak ada transaksi yang cocok|Belum ada transaksi)$/")).ToBeVisible()
	p.Role("button", "Periode: Kemarin").Click()
	p.Role("menuitemradio", "Hari ini").Click()

	// Filter by number, open the sale.
	p.Role("searchbox", "/^Cari no\\./").Fill(two.GetSaleNo())
	san_e2e.Expect(p.Role("row", "").Filter(one.GetSaleNo())).ToBeHidden()
	p.Role("row", "").Filter(two.GetSaleNo()).Click()
	p.ExpectURL(`/orders/` + two.GetId() + `$`)
	san_e2e.Expect(p.Role("heading", two.GetSaleNo()).First()).ToBeVisible()
	san_e2e.Expect(p.TestID("sale-totals")).ToContainText("/Total\\s*Rp\\s*" + rp(10000) + "/")

	// Print: the receipt goes to the till's printer (none picked = automatic).
	sellSpyPrints(t, p)
	p.Role("button", "Cetak struk").First().Click()
	sellPrintedTo(t, p, two.GetId(), "", "")

	// Refund it (Aksi lain ▸ Refund, the reason, goods back to stock).
	p.Role("button", "Aksi lain").Click()
	p.Role("menuitem", "Refund").Click()
	dlg := p.Role("dialog", "Refund "+two.GetSaleNo())
	san_e2e.Expect(dlg).ToBeVisible()
	dlg.TestID("refund-reason").Fill("Salah ambil rasa")
	dlg.Role("button", "Refund").Click()
	san_e2e.Expect(p.Text("Transaksi " + two.GetSaleNo() + " dikembalikan")).ToBeVisible()
	san_e2e.Expect(dlg).ToBeHidden()

	// The refunded sale moves to Dikembalikan.
	p.Goto("/orders?q=refunded")
	san_e2e.Expect(p.Role("radio", "/^Dikembalikan\\s*1$/")).ToBeChecked()
	row := p.Role("row", "").Filter(two.GetSaleNo())
	san_e2e.Expect(row).ToBeVisible()
	san_e2e.Expect(row).ToContainText("Dikembalikan")
	san_e2e.Expect(p.Role("row", "").Filter(one.GetSaleNo())).ToBeHidden()
	san_e2e.Expect(p.Role("radio", "/^Selesai\\s*1$/")).ToBeVisible()

	if got := sellGetSale(t, s, two.GetId()); got.GetStatus() != posv1.SaleStatus_SALE_STATUS_REFUNDED || got.GetRefundReason() != "Salah ambil rasa" {
		t.Fatalf("sale %s status=%v reason=%q after the refund", two.GetSaleNo(), got.GetStatus(), got.GetRefundReason())
	}
	if got := sellOnHand(t, s, teh); got != 29 {
		t.Fatalf("stock %d after selling 3 and refunding 2 with restock, want 29", got)
	}
}

// acceptance: CREDIT-19
func TestV2Sell_OrderPageReceivesPartPayment(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	beras := s.Product(t, "BR"+m, "Beras 5kg "+m, "karung", 70000)
	s.Stock(t, beras, "LB"+m, 20, 60000)
	cust := sellCustomer(t, s, "Toko Makmur "+m, "0815"+m[len(m)-6:])
	paid := sellCashSale(t, s, 1, beras)
	owed := sellCreditSale(t, s, cust.GetId(), 14, 2, beras) // 140.000 owed

	p := s.OwnerPage(t)
	p.Goto("/orders")
	p.Role("radio", "/^Belum lunas\\s*1$/").Click()
	san_e2e.Expect(p.Role("row", "").Filter(paid.GetSaleNo())).ToBeHidden()
	row := p.Role("row", "").Filter(owed.GetSaleNo())
	san_e2e.Expect(row).ToContainText("Belum lunas")
	row.Click()
	p.ExpectURL(`/orders/` + owed.GetId() + `$`)
	totals := p.TestID("sale-totals")
	san_e2e.Expect(totals).ToContainText("/Sisa tagihan\\s*Rp\\s*" + rp(140000) + "/")

	p.Role("button", "Terima pembayaran").First().Click()
	dlg := p.Role("dialog", "Terima pembayaran")
	san_e2e.Expect(dlg).ToBeVisible()
	dlg.Role("textbox", "Jumlah").Fill("50000")
	// A fresh shop has no Kas & bank account: the dialog says the payment is
	// "recorded on the sale only", yet sends account "" with payment source
	// UNSPECIFIED, which ReceiveSalePayment refuses (sale.payment_destination_required).
	dlg.Role("button", "Terima pembayaran").Click()
	san_e2e.Expect(p.Text("/Rp\\s*" + rp(50000) + " diterima untuk " + owed.GetSaleNo() + "/")).ToBeVisible()
	san_e2e.Expect(dlg).ToBeHidden()

	// The payment is listed and what is owed goes down.
	pays := p.TestID("card-payments")
	san_e2e.Expect(pays).ToContainText("Pembayaran diterima")
	san_e2e.Expect(pays).ToContainText("/Rp\\s*" + rp(50000) + "/")
	san_e2e.Expect(totals).ToContainText("/Sudah dibayar\\s*Rp\\s*" + rp(50000) + "/")
	san_e2e.Expect(totals).ToContainText("/Sisa tagihan\\s*Rp\\s*" + rp(90000) + "/")

	got := sellGetSale(t, s, owed.GetId())
	if got.GetOutstanding() != 90000 || len(got.GetPayments()) != 1 || got.GetPayments()[0].GetAmount() != 50000 ||
		got.GetPaymentStatus() != posv1.SalePaymentStatus_SALE_PAYMENT_STATUS_UNPAID {
		t.Fatalf("after paying 50.000 of 140.000: outstanding=%d payments=%d status=%v", got.GetOutstanding(), len(got.GetPayments()), got.GetPaymentStatus())
	}
}

// acceptance: CREDIT-20
func TestV2Sell_CustomerPiutangTabCollects(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	minyak := s.Product(t, "MY"+m, "Minyak Goreng 2L "+m, "pouch", 35000)
	s.Stock(t, minyak, "LM"+m, 20, 30000)
	cust := sellCustomer(t, s, "Warung Pak Darto "+m, "0816"+m[len(m)-6:])
	a := sellCreditSale(t, s, cust.GetId(), 7, 1, minyak)  // 35.000
	b := sellCreditSale(t, s, cust.GetId(), 21, 2, minyak) // 70.000
	// The shop keeps a cash box in Kas & bank, so the payment has an account
	// to go into (with none, ReceiveSalePayment is refused: see CREDIT-19).
	rpc(s.As.Finance.CreateAccount(context.Background(), connect.NewRequest(&financev1.CreateAccountRequest{
		Type: financev1.AccountType_ACCOUNT_TYPE_CASH, Name: "Kas Toko",
	}))).Must(t, "CreateAccount")

	p := s.OwnerPage(t)
	p.Goto("/customers/" + cust.GetId() + "?tab=receivables")
	san_e2e.Expect(p.Text("/^dari 2 penjualan tempo$/")).ToBeVisible()
	san_e2e.Expect(p.Text("/^Rp\\s*" + rp(105000) + "$/").First()).ToBeVisible()
	aging := p.Role("list", "Umur piutang")
	san_e2e.Expect(aging).ToContainText("/0-30 hari\\s*Rp\\s*" + rp(105000) + "\\s*2 penjualan/")
	table := p.Role("table", "Piutang "+cust.GetName())
	san_e2e.Expect(table.Role("row", "").Filter(a.GetSaleNo())).ToContainText("Belum lunas")
	san_e2e.Expect(table.Role("row", "").Filter(b.GetSaleNo())).ToContainText("Belum lunas")

	// Pay sale A in full (the amount starts on what it still owes).
	table.Role("row", "").Filter(a.GetSaleNo()).Role("button", "Terima pembayaran").Click()
	dlg := p.Role("dialog", "Terima pembayaran")
	san_e2e.Expect(dlg).ToBeVisible()
	san_e2e.Expect(dlg).ToContainText(a.GetSaleNo())
	dlg.Role("button", "Terima pembayaran").Click()
	san_e2e.Expect(p.Text("/Rp\\s*" + rp(35000) + " diterima untuk " + a.GetSaleNo() + "/")).ToBeVisible()
	san_e2e.Expect(dlg).ToBeHidden()

	// The total and the aging go down; the paid sale leaves the owed list.
	san_e2e.Expect(p.Text("/^dari 1 penjualan tempo$/")).ToBeVisible()
	san_e2e.Expect(p.Text("/^Rp\\s*" + rp(70000) + "$/").First()).ToBeVisible()
	san_e2e.Expect(aging).ToContainText("/0-30 hari\\s*Rp\\s*" + rp(70000) + "\\s*1 penjualan/")
	san_e2e.Expect(table.Role("row", "").Filter(a.GetSaleNo())).ToBeHidden()
	san_e2e.Expect(table.Role("row", "").Filter(b.GetSaleNo())).ToBeVisible()

	// Sale A is Lunas.
	if got := sellGetSale(t, s, a.GetId()); got.GetPaymentStatus() != posv1.SalePaymentStatus_SALE_PAYMENT_STATUS_PAID || got.GetOutstanding() != 0 {
		t.Fatalf("sale %s after paying in full: status=%v outstanding=%d, want PAID 0", a.GetSaleNo(), got.GetPaymentStatus(), got.GetOutstanding())
	}
	sum := rpc(s.As.Sales.GetReceivablesSummary(context.Background(), connect.NewRequest(&posv1.GetReceivablesSummaryRequest{
		CustomerId: cust.GetId(),
	}))).Must(t, "GetReceivablesSummary")
	if sum.GetOutstanding() != 70000 {
		t.Fatalf("receivables of %s %d after collecting 35.000 of 105.000, want 70.000", cust.GetName(), sum.GetOutstanding())
	}
}
