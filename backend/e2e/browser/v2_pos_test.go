package browser

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	customerv1 "github.com/justmart/backend/gen/customer_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	posv1 "github.com/justmart/backend/gen/pos_iface/v1"
	prescriptionv1 "github.com/justmart/backend/gen/prescription_iface/v1"
	settingsv1 "github.com/justmart/backend/gen/settings_iface/v1"
)

// The v2 cashier (/pos, full screen) and the selling helpers the Pesanan,
// Piutang and Resep tests share (prefix sell).

// sellPharmacy switches the shop to pharmacy mode with the prescription gate on
// ("Wajib scan resep"), keeping every other setting.
func sellPharmacy(t *testing.T, s *Shop) {
	t.Helper()
	ctx := context.Background()
	cur := rpc(s.As.Settings.GetSettings(ctx, connect.NewRequest(&settingsv1.GetSettingsRequest{}))).Must(t, "GetSettings").GetSettings()
	on := true
	rpc(s.As.Settings.UpdateSettings(ctx, connect.NewRequest(&settingsv1.UpdateSettingsRequest{
		LowStockThreshold:   cur.GetLowStockThreshold(),
		AppTitle:            cur.GetAppTitle(),
		BusinessType:        settingsv1.BussinessType_BUSSINESS_TYPE_PHARMACY_SHOP,
		RefundWindowDays:    cur.GetRefundWindowDays(),
		RequirePrescription: &on,
	}))).Must(t, "UpdateSettings")
}

// sellRxProduct creates a prescription-only product (base unit only).
func sellRxProduct(t *testing.T, s *Shop, sku, name, unit string, price int64) *inventoryv1.Product {
	t.Helper()
	r := rpc(s.As.Products.CreateProduct(context.Background(), connect.NewRequest(&inventoryv1.CreateProductRequest{
		Sku: sku, Name: name, Unit: unit, UnitPrice: price, PrescriptionRequired: true,
	}))).Must(t, "CreateProduct (Rx)")
	return r.GetProduct()
}

// sellCustomer creates a customer (pelanggan / pasien).
func sellCustomer(t *testing.T, s *Shop, name, phone string) *customerv1.Customer {
	t.Helper()
	r := rpc(s.As.Customers.CreateCustomer(context.Background(),
		connect.NewRequest(&customerv1.CreateCustomerRequest{Name: name, Phone: phone}))).Must(t, "CreateCustomer")
	return r.GetCustomer()
}

// sellRx writes an active prescription for customerID: qty base units of each product.
func sellRx(t *testing.T, s *Shop, customerID, doctor string, qty int32, products ...*inventoryv1.Product) *prescriptionv1.Prescription {
	t.Helper()
	items := make([]*prescriptionv1.PrescriptionItemInput, 0, len(products))
	for _, p := range products {
		items = append(items, &prescriptionv1.PrescriptionItemInput{ProductId: p.GetId(), PrescribedQty: qty, DosageInstructions: "3 x sehari"})
	}
	r := rpc(s.As.Prescriptions.CreatePrescription(context.Background(), connect.NewRequest(&prescriptionv1.CreatePrescriptionRequest{
		CustomerId: customerID, IssuerName: doctor, IssuedAt: sellDay(0), Items: items,
	}))).Must(t, "CreatePrescription")
	return r.GetPrescription()
}

// sellDay is today + days as the shop's local YYYY-MM-DD (the test shop runs
// on this machine, so its local day is ours).
func sellDay(days int) string { return time.Now().AddDate(0, 0, days).Format("2006-01-02") }

// sellDraft starts a sale as the owner with qty base units of each product.
func sellDraft(t *testing.T, s *Shop, qty int32, products ...*inventoryv1.Product) *posv1.Sale {
	t.Helper()
	ctx := context.Background()
	sale := rpc(s.As.Sales.StartSale(ctx, connect.NewRequest(&posv1.StartSaleRequest{}))).Must(t, "StartSale").GetSale()
	for _, p := range products {
		sale = rpc(s.As.Sales.AddItem(ctx, connect.NewRequest(&posv1.AddItemRequest{
			SaleId: sale.GetId(), ProductId: p.GetId(), Qty: qty,
		}))).Must(t, "AddItem").GetSale()
	}
	return sale
}

// sellCashSale finishes a cash sale of qty base units of p, paid exact.
func sellCashSale(t *testing.T, s *Shop, qty int32, p *inventoryv1.Product) *posv1.Sale {
	t.Helper()
	sale := sellDraft(t, s, qty, p)
	return rpc(s.As.Sales.CompleteSale(context.Background(), connect.NewRequest(&posv1.CompleteSaleRequest{
		SaleId: sale.GetId(), PaymentSource: posv1.PaymentSource_PAYMENT_SOURCE_CASH, PaidAmount: sale.GetTotal(),
	}))).Must(t, "CompleteSale (cash)").GetSale()
}

// sellCreditSale finishes a Tempo sale to customerID, due in dueDays, with no
// down payment: the whole total is owed (Belum lunas).
func sellCreditSale(t *testing.T, s *Shop, customerID string, dueDays int, qty int32, p *inventoryv1.Product) *posv1.Sale {
	t.Helper()
	ctx := context.Background()
	sale := sellDraft(t, s, qty, p)
	rpc(s.As.Sales.SetSaleCustomer(ctx, connect.NewRequest(&posv1.SetSaleCustomerRequest{SaleId: sale.GetId(), CustomerId: customerID}))).Must(t, "SetSaleCustomer")
	return rpc(s.As.Sales.CompleteSale(ctx, connect.NewRequest(&posv1.CompleteSaleRequest{
		SaleId: sale.GetId(), IsCredit: true, DueDate: sellDay(dueDays),
	}))).Must(t, "CompleteSale (credit)").GetSale()
}

// sellGetSale reads a sale over the API.
func sellGetSale(t *testing.T, s *Shop, id string) *posv1.Sale {
	t.Helper()
	return rpc(s.As.Sales.GetSale(context.Background(), connect.NewRequest(&posv1.GetSaleRequest{Id: id}))).Must(t, "GetSale").GetSale()
}

// sellOnHand is the stock of p over all its lots.
func sellOnHand(t *testing.T, s *Shop, p *inventoryv1.Product) int64 {
	t.Helper()
	r := rpc(s.As.Batches.ListBatches(context.Background(), connect.NewRequest(&inventoryv1.ListBatchesRequest{
		ProductId: p.GetId(), Limit: 100,
	}))).Must(t, "ListBatches")
	var n int64
	for _, b := range r.GetBatches() {
		n += b.GetCurrentQuantity()
	}
	return n
}

// sellSpyPrints wraps the page's fetch so every PrintReceipt request body (the
// sale and the printer it targets) and its HTTP status are kept on window. A
// full navigation (Goto) drops it: install it again after one.
func sellSpyPrints(t *testing.T, p *san_e2e.Page) {
	t.Helper()
	var ok bool
	p.Evaluate(`(() => {
		if (window.__sellSpy) return true;
		window.__sellSpy = true;
		window.__sellPrints = [];
		const orig = window.fetch.bind(window);
		window.fetch = (input, init) => {
			const url = typeof input === "string" ? input : (input && input.url) || String(input);
			const res = orig(input, init);
			if (!url.includes("/PrintReceipt")) return res;
			let body = init && init.body;
			try {
				if (body instanceof Uint8Array || body instanceof ArrayBuffer) body = new TextDecoder().decode(body);
			} catch (e) {}
			const rec = { body: String(body), status: 0 };
			window.__sellPrints.push(rec);
			return res.then((r) => { rec.status = r.status; return r; });
		};
		return true;
	})()`, &ok)
}

// sellPrint is one PrintReceipt request the page sent.
type sellPrint struct {
	SaleID, DeviceID, Printer string
	Status                    int
}

// sellPrints returns the PrintReceipt requests sent since sellSpyPrints,
// waiting up to 10 s for at least one to have answered.
func sellPrints(t *testing.T, p *san_e2e.Page) []sellPrint {
	t.Helper()
	var raw []struct {
		Body   string `json:"body"`
		Status int    `json:"status"`
	}
	for end := time.Now().Add(10 * time.Second); ; {
		p.Evaluate(`(window.__sellPrints || [])`, &raw)
		if (len(raw) > 0 && raw[len(raw)-1].Status != 0) || time.Now().After(end) {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	out := make([]sellPrint, 0, len(raw))
	for _, r := range raw {
		var b struct {
			SaleID   string `json:"saleId"`
			DeviceID string `json:"connectorDeviceId"`
			Printer  string `json:"printerName"`
		}
		if err := json.Unmarshal([]byte(r.Body), &b); err != nil {
			t.Fatalf("PrintReceipt body is not JSON: %q (%v)", r.Body, err)
		}
		out = append(out, sellPrint{SaleID: b.SaleID, DeviceID: b.DeviceID, Printer: b.Printer, Status: r.Status})
	}
	return out
}

// sellPrintedTo checks the page asked to print saleID on deviceID|printer
// ("" both = the till's automatic printer) and that the UI told the outcome.
// The test shop has no printer (printer.enabled false, connector mode tcp, no
// connector), so the server answers "printing is not configured" and the UI
// says "Struk tidak dapat dicetak": the request and its target are what a
// headless test can prove.
func sellPrintedTo(t *testing.T, p *san_e2e.Page, saleID, deviceID, printer string) {
	t.Helper()
	san_e2e.Expect(p.Text(`/^Struk (\S+ dikirim ke printer|tidak dapat dicetak)$/`).First()).ToBeVisible()
	prints := sellPrints(t, p)
	if len(prints) == 0 {
		t.Fatal("no PrintReceipt request was sent")
	}
	last := prints[len(prints)-1]
	if last.SaleID != saleID || last.DeviceID != deviceID || last.Printer != printer {
		t.Fatalf("PrintReceipt went to sale %q device %q printer %q, want sale %q device %q printer %q",
			last.SaleID, last.DeviceID, last.Printer, saleID, deviceID, printer)
	}
	t.Logf("PrintReceipt sent for %s to %q|%q, HTTP %d", saleID, deviceID, printer, last.Status)
}

// acceptance: POS-18
func TestV2Sell_PosScanRxGateCashF8Print(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	sellPharmacy(t, s)
	m := marker()
	vit := s.Product(t, "VC"+m, "Vitamin C "+m, "strip", 5000)
	s.Stock(t, vit, "LV"+m, 20, 3000)
	amox := sellRxProduct(t, s, "AX"+m, "Amoxicillin "+m, "strip", 12000)
	s.Stock(t, amox, "LA"+m, 10, 8000)
	budi := sellCustomer(t, s, "Budi "+m, "0812"+m[len(m)-6:])
	rx := sellRx(t, s, budi.GetId(), "dr. Sari", 1, amox)
	cashier := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir Ani")
	tok := s.Login(t, cashier.Email, cashier.Password)

	// The till's chosen printer (PrinterMenu, saved per device).
	const device, printer = "till-7", "Kasir Depan"
	p := s.Page(t, tok, s.MainWarehouse, Storage(map[string]string{"justmart_pos_printer": device + "|" + printer}))
	p.Goto("/pos")
	sellSpyPrints(t, p)

	// Scan: the exact SKU + Enter goes straight into the cart.
	search := p.TestID("pos-search")
	search.Fill(vit.GetSku())
	san_e2e.Expect(p.TestID("result-" + vit.GetSku() + "-strip")).ToBeVisible()
	search.Press("Enter")
	san_e2e.Expect(p.TestID("line-" + vit.GetSku())).ToBeVisible()

	// The prescription medicine waits for a prescription.
	search.Fill(amox.GetName())
	p.TestID("result-" + amox.GetSku() + "-strip").Click()
	dlg := p.TestID("pos-rx-dialog")
	san_e2e.Expect(dlg).ToBeVisible()
	san_e2e.Expect(dlg).ToContainText(amox.GetName() + " perlu resep")
	san_e2e.Expect(p.TestID("line-" + amox.GetSku()).IncludeHidden()).ToHaveCount(0)
	dlg.TestID("pick-rx-" + rx.GetRxNo()).Click()
	san_e2e.Expect(dlg).ToBeHidden()
	san_e2e.Expect(p.TestID("pos-rx-attached")).ToContainText(rx.GetRxNo())
	san_e2e.Expect(p.TestID("line-" + amox.GetSku())).ToBeVisible()
	san_e2e.Expect(p.TestID("total-total")).ToContainText("/" + rp(17000) + "/")

	// Pay cash, F8.
	p.TestID("pay-cash").Click()
	p.TestID("pos-paid").Fill("50000")
	san_e2e.Expect(p.TestID("pos-change")).ToContainText("/" + rp(33000) + "/")
	p.Press("F8")
	done := p.TestID("pos-done")
	san_e2e.Expect(done).ToBeVisible()
	san_e2e.Expect(done.TestID("pos-done-change")).ToContainText("/" + rp(33000) + "/")

	// Stock went down, the prescription was given.
	sales := rpc(s.As.Sales.ListSales(context.Background(), connect.NewRequest(&posv1.ListSalesRequest{
		Status: posv1.SaleStatus_SALE_STATUS_COMPLETED, Limit: 10,
	}))).Must(t, "ListSales")
	if len(sales.GetSales()) != 1 {
		t.Fatalf("want 1 completed sale, got %d", len(sales.GetSales()))
	}
	sale := sales.GetSales()[0]
	if sale.GetPrescriptionId() != rx.GetId() || sale.GetTotal() != 17000 || sale.GetPaidAmount() != 50000 {
		t.Fatalf("sale rx=%q total=%d paid=%d, want rx %q total 17000 paid 50000", sale.GetPrescriptionId(), sale.GetTotal(), sale.GetPaidAmount(), rx.GetId())
	}
	if got := sellOnHand(t, s, vit); got != 19 {
		t.Fatalf("Vitamin C stock %d after selling 1 of 20, want 19", got)
	}
	if got := sellOnHand(t, s, amox); got != 9 {
		t.Fatalf("Amoxicillin stock %d after selling 1 of 10, want 9", got)
	}

	// Print: the receipt goes to the chosen printer.
	done.TestID("pos-print").Click()
	sellPrintedTo(t, p, sale.GetId(), device, printer)
}

// acceptance: CREDIT-18
func TestV2Sell_PosTempoShowsOwedAndDue(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	gula := s.Product(t, "GL"+m, "Gula Pasir "+m, "kg", 18000)
	s.Stock(t, gula, "LG"+m, 50, 14000)
	cust := sellCustomer(t, s, "Warung Bu Tini "+m, "0813"+m[len(m)-6:])
	cashier := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir Budi")
	tok := s.Login(t, cashier.Email, cashier.Password)

	p := s.Page(t, tok, s.MainWarehouse)
	p.Goto("/pos")

	// 3 kg of sugar: 54.000.
	search := p.TestID("pos-search")
	search.Fill(gula.GetSku())
	san_e2e.Expect(p.TestID("result-" + gula.GetSku() + "-kg")).ToBeVisible()
	search.Press("Enter")
	san_e2e.Expect(p.TestID("line-" + gula.GetSku())).ToBeVisible()
	p.TestID("step-" + gula.GetSku() + "-more").Click()
	p.TestID("step-" + gula.GetSku() + "-more").Click()
	san_e2e.Expect(p.TestID("total-total")).ToContainText("/" + rp(54000) + "/")

	// Attach the customer.
	p.TestID("pos-pick-customer").Click()
	cd := p.TestID("pos-customer-dialog")
	san_e2e.Expect(cd).ToBeVisible()
	cd.Role("searchbox", "Cari nama atau no. HP").Fill(cust.GetName())
	cd.TestID("pick-" + cust.GetId()).Click()
	san_e2e.Expect(cd).ToBeHidden()
	san_e2e.Expect(p.TestID("pos-customer")).ToContainText(cust.GetName())

	// Tempo: a due date and a down payment of 20.000 in cash.
	p.TestID("pay-credit").Click()
	credit := p.TestID("pos-credit")
	san_e2e.Expect(credit).ToBeVisible()
	due := time.Now().AddDate(0, 0, 10)
	dueField := credit.Role("combobox", "Jatuh tempo")
	dueField.Fill(due.Format("02/01/06"))
	dueField.Press("Enter")
	p.TestID("pos-down").Fill("20000")
	san_e2e.Expect(p.TestID("pos-owed")).ToContainText("/" + rp(34000) + "/")
	p.TestID("pos-paid").Fill("20000")
	p.TestID("pos-finish").Click()

	// The result window shows what is still owed and the due date.
	done := p.TestID("pos-done")
	san_e2e.Expect(done).ToBeVisible()
	dueText := due.Format("2") + " " + sellMonthID[due.Month()-1]
	san_e2e.Expect(done).ToContainText("/Sisa tagihan \\(jatuh tempo " + dueText + "[^)]*\\)\\s*Rp\\s*" + rp(34000) + "/")

	sales := rpc(s.As.Sales.ListSales(context.Background(), connect.NewRequest(&posv1.ListSalesRequest{
		Status: posv1.SaleStatus_SALE_STATUS_COMPLETED, Limit: 10,
	}))).Must(t, "ListSales")
	if len(sales.GetSales()) != 1 {
		t.Fatalf("want 1 completed sale, got %d", len(sales.GetSales()))
	}
	sale := sales.GetSales()[0]
	if !sale.GetIsCredit() || sale.GetDueDate() != due.Format("2006-01-02") || sale.GetDownPayment() != 20000 ||
		sale.GetOutstanding() != 34000 || sale.GetCustomerId() != cust.GetId() {
		t.Fatalf("credit sale is_credit=%v due=%q down=%d owed=%d customer=%q", sale.GetIsCredit(), sale.GetDueDate(),
			sale.GetDownPayment(), sale.GetOutstanding(), sale.GetCustomerId())
	}
}

// sellMonthID are the short Indonesian month names formatShortDate prints.
var sellMonthID = [12]string{"Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"}
