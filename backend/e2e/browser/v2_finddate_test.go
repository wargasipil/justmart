package browser

import (
	"context"
	"net/http"
	"regexp"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/glebarez/sqlite"
	"github.com/wargasipil/san_e2e"
	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"

	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/gen/inventory_iface/v1/inventoryifacev1connect"
	purchasingv1 "github.com/justmart/backend/gen/purchasing_iface/v1"
)

// Find by date on the frontend_v2 lists (P4): Pesanan, Restok, Mutasi stok and
// Batch take a from–to range of the user's own (the kit's DateRangePicker
// behind "Pilih tanggal…" / the phone filter sheet's "Pilih tanggal"), Restok
// has a Semua chip, a Diterima date and a pabrik filter, and a default period
// never hides older records behind zero chips.

// dateExec runs one statement on the shop's SQLite file: the past no RPC can
// write (a sale made weeks ago, a movement, a lot received last month).
func dateExec(t *testing.T, s *Shop, sql string, args ...any) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open("file:"+s.DBPath+"?_pragma=busy_timeout(5000)"), &gorm.Config{Logger: gormlogger.Default.LogMode(gormlogger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, _ := db.DB()
	defer sqlDB.Close()
	res := db.Exec(sql, args...)
	if res.Error != nil || res.RowsAffected == 0 {
		t.Fatalf("%s: %v (%d rows)", sql, res.Error, res.RowsAffected)
	}
}

// dateRangeText is a range as typed in the kit's range field (D/M/YYYY).
func dateRangeText(from, to time.Time) string { return stkDMY(from) + " – " + stkDMY(to) }

// datePick opens the desktop period button (its testid) and applies a range.
func datePick(p *san_e2e.Page, testID string, from, to time.Time) {
	p.TestID(testID).Click()
	p.TestID(testID + "-custom").Click()
	field := p.Role("combobox", "Pilih tanggal")
	field.Fill(dateRangeText(from, to))
	field.Press("Enter")
}

// acceptance: DATE-9
func TestV2Date_OrdersRangeAndOlderSales(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	teh := s.Product(t, "DT"+m, "Teh Celup "+m, "kotak", 5000)
	s.Stock(t, teh, "LD"+m, 50, 3000)
	cust := sellCustomer(t, s, "Toko Lama "+m, "0816"+m[len(m)-6:])
	today := sellCashSale(t, s, 1, teh)
	oldCash := sellCashSale(t, s, 2, teh)
	oldOwed := sellCreditSale(t, s, cust.GetId(), 30, 3, teh)
	ago := time.Now().AddDate(0, 0, -20)
	for _, id := range []string{oldCash.GetId(), oldOwed.GetId()} {
		dateExec(t, s, "UPDATE sales SET created_at = ?, completed_at = ? WHERE id = ?", ago, ago, id)
	}
	row := func(p *san_e2e.Page, no string) san_e2e.Locator { return p.Role("row", "").Filter(no) }

	p := s.OwnerPage(t)
	p.Goto("/orders")
	// Today: one sale; the debt from 20 days ago still counts under Belum lunas.
	san_e2e.Expect(p.Role("radio", "/^Semua\\s*1$/")).ToBeVisible()
	san_e2e.Expect(p.Role("radio", "/^Belum lunas\\s*1$/")).ToBeVisible()
	san_e2e.Expect(row(p, today.GetSaleNo())).ToBeVisible()
	san_e2e.Expect(row(p, oldCash.GetSaleNo())).ToBeHidden()
	p.Role("radio", "/^Belum lunas/").Click()
	san_e2e.Expect(row(p, oldOwed.GetSaleNo())).ToBeVisible()
	p.Role("radio", "/^Semua/").Click()

	// Pilih tanggal: the days around 20 days ago hold the two older sales only.
	datePick(p, "period", ago.AddDate(0, 0, -1), ago.AddDate(0, 0, 1))
	p.ExpectURL(`p=custom&from=\d{4}-\d{2}-\d{2}&to=`)
	san_e2e.Expect(row(p, oldCash.GetSaleNo())).ToBeVisible()
	san_e2e.Expect(row(p, oldOwed.GetSaleNo())).ToBeVisible()
	san_e2e.Expect(row(p, today.GetSaleNo())).ToBeHidden()
	san_e2e.Expect(p.Role("radio", "/^Semua\\s*2$/")).ToBeVisible()
	san_e2e.Expect(p.TestID("order-tiles")).ToContainText("/Transaksi\\s*2\\b/")

	// Kemarin: nothing; the empty list offers every date, which shows all three.
	p.TestID("period").Click()
	p.Role("menuitemradio", "Kemarin").Click()
	san_e2e.Expect(p.Role("radio", "/^Semua\\s*0?$/")).ToBeVisible()
	p.TestID("see-all-time").Click()
	p.ExpectURL(`p=all`)
	for _, s := range []string{today.GetSaleNo(), oldCash.GetSaleNo(), oldOwed.GetSaleNo()} {
		san_e2e.Expect(row(p, s)).ToBeVisible()
	}
}

// acceptance: DATE-10
func TestV2Date_OrdersRangeOnPhone(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	teh := s.Product(t, "DP"+m, "Kopi Sachet "+m, "pcs", 2000)
	s.Stock(t, teh, "LP"+m, 50, 1000)
	today := sellCashSale(t, s, 1, teh)
	old := sellCashSale(t, s, 2, teh)
	ago := time.Now().AddDate(0, 0, -12)
	dateExec(t, s, "UPDATE sales SET created_at = ?, completed_at = ? WHERE id = ?", ago, ago, old.GetId())

	p := s.OwnerPage(t, Phone())
	p.Goto("/orders")
	san_e2e.Expect(p.Text("/" + today.GetSaleNo() + "/").First()).ToBeVisible()
	san_e2e.Expect(p.TestID("period")).ToBeHidden() // the desktop button is not on a phone
	p.TestID("filter-sheet-button").Click()
	san_e2e.Expect(p.TestID("sheet-period-month")).ToBeVisible()
	field := p.Role("combobox", "Pilih tanggal")
	field.Fill(dateRangeText(ago.AddDate(0, 0, -1), ago.AddDate(0, 0, 1)))
	field.Press("Enter")
	p.ExpectURL(`p=custom`)
	p.Press("Escape")
	san_e2e.Expect(p.Text("/" + old.GetSaleNo() + "/").First()).ToBeVisible()
	san_e2e.Expect(p.Text("/" + today.GetSaleNo() + "/")).ToHaveCount(0)
	NoSideScroll(t, p)
}

// dateManufacturer creates a pabrik over the API (the shared clients carry no
// manufacturer service).
func dateManufacturer(t *testing.T, s *Shop, code, name string) *inventoryv1.Manufacturer {
	t.Helper()
	c := inventoryifacev1connect.NewManufacturerServiceClient(http.DefaultClient, s.URL+"/api", connect.WithInterceptors(bearer(s.Owner.Access)))
	return rpc(c.CreateManufacturer(context.Background(), connect.NewRequest(&inventoryv1.CreateManufacturerRequest{Code: code, Name: name}))).
		Must(t, "CreateManufacturer").GetManufacturer()
}

// acceptance: DATE-11
func TestV2Date_RestockAllChipReceivedDateAndMaker(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	ctx := context.Background()
	sup := s.Supplier(t, "DS"+m, "Pemasok Tanggal "+m)
	prod := s.Product(t, "DR"+m, "Gula Pasir "+m, "pcs", 15000)
	maker := dateManufacturer(t, s, "PB"+m, "Pabrik Manis "+m)

	// A draft today, sourced from the pabrik.
	draft := rpc(s.As.POs.CreatePurchaseOrder(ctx, connect.NewRequest(&purchasingv1.CreatePurchaseOrderRequest{
		SupplierId: sup.GetId(),
		Items:      []*purchasingv1.PurchaseOrderItemInput{{ProductId: prod.GetId(), OrderedQty: 5, PackCostPrice: 12000, ManufacturerId: maker.GetId()}},
	}))).Must(t, "CreatePurchaseOrder").GetOrder()
	// An order made 40 days ago whose goods came in 35 days ago, paid off.
	old := rpc(s.As.POs.CreatePurchaseOrder(ctx, connect.NewRequest(&purchasingv1.CreatePurchaseOrderRequest{
		SupplierId: sup.GetId(),
		Items:      []*purchasingv1.PurchaseOrderItemInput{{ProductId: prod.GetId(), OrderedQty: 4, PackCostPrice: 12000}},
	}))).Must(t, "CreatePurchaseOrder").GetOrder()
	rpc(s.As.POs.SendPurchaseOrder(ctx, connect.NewRequest(&purchasingv1.SendPurchaseOrderRequest{Id: old.GetId()}))).Must(t, "SendPurchaseOrder")
	came := time.Now().AddDate(0, 0, -35)
	rpc(s.As.Receipts.CreateReceipt(ctx, connect.NewRequest(&purchasingv1.CreateReceiptRequest{
		PurchaseOrderId: old.GetId(),
		ReceivedAt:      came.Format("2006-01-02"),
		Lines: []*purchasingv1.ReceiveLineInput{{
			PurchaseOrderItemId: old.GetItems()[0].GetId(), Qty: 4, UnitCostPrice: 12000, BatchNumber: "OLD-" + m, ExpiryDate: "2099-12-31",
		}},
	}))).Must(t, "CreateReceipt")
	rpc(s.As.Payments.PayPurchase(ctx, connect.NewRequest(&purchasingv1.PayPurchaseRequest{PurchaseOrderId: old.GetId(), Amount: 48000}))).
		Must(t, "PayPurchase")
	dateExec(t, s, "UPDATE purchase_orders SET created_at = ? WHERE id = ?", time.Now().AddDate(0, 0, -40), old.GetId())
	row := func(p *san_e2e.Page, no string) san_e2e.Locator { return p.Role("row", "").Filter(no) }

	p := s.OwnerPage(t)
	p.Goto("/purchasing")
	// Semua: every state under the period (this month): only today's draft.
	p.Role("radio", "/^Semua/").Click()
	p.ExpectURL(`q=all`)
	san_e2e.Expect(p.Role("radio", "/^Semua\\s*1$/")).ToBeChecked()
	san_e2e.Expect(row(p, draft.GetPoNo())).ToBeVisible()
	san_e2e.Expect(row(p, old.GetPoNo())).ToBeHidden()

	// Searching the old order's number finds nothing this month: the empty
	// list offers every state and all time, where it is.
	p.Role("searchbox", "/^Cari/").Fill(old.GetPoNo())
	p.TestID("search-everywhere").Click()
	p.ExpectURL(`p=all`)
	san_e2e.Expect(row(p, old.GetPoNo())).ToBeVisible()
	p.Role("searchbox", "/^Cari/").Fill("")

	// Diterima + Pilih tanggal around the day the goods came in: only it.
	p.TestID("period").Click()
	p.TestID("period-field-received").Click()
	p.TestID("period-custom").Click()
	field := p.Role("combobox", "Pilih tanggal")
	field.Fill(dateRangeText(came.AddDate(0, 0, -1), came.AddDate(0, 0, 1)))
	field.Press("Enter")
	p.ExpectURL(`d=received`)
	san_e2e.Expect(p.TestID("period")).ToContainText("Diterima ·")
	san_e2e.Expect(row(p, old.GetPoNo())).ToBeVisible()
	san_e2e.Expect(row(p, draft.GetPoNo())).ToBeHidden()

	// Back to all time, then Filter by the pabrik: the order with a line from it.
	p.TestID("period").Click()
	p.TestID("period-all").Click()
	san_e2e.Expect(row(p, draft.GetPoNo())).ToBeHidden() // nothing came in on the draft
	p.TestID("period").Click()
	p.TestID("period-field-created").Click()
	p.Press("Escape")
	san_e2e.Expect(row(p, draft.GetPoNo())).ToBeVisible()
	san_e2e.Expect(row(p, old.GetPoNo())).ToBeVisible()
	p.TestID("filter").Click()
	p.TestID("filter-maker").Fill("Pabrik Manis")
	p.Role("button", "/^"+regexp.QuoteMeta(maker.GetName())+"/").Click()
	p.Press("Escape")
	p.ExpectURL(`maker=`)
	san_e2e.Expect(p.TestID("filter-chips")).ToContainText("Pabrik: " + maker.GetName())
	san_e2e.Expect(row(p, draft.GetPoNo())).ToBeVisible()
	san_e2e.Expect(row(p, old.GetPoNo())).ToBeHidden()

	// Phone: the sheet holds Tanggal, the period chips, Pilih tanggal and Pabrik.
	ph := s.OwnerPage(t, Phone())
	ph.Goto("/purchasing?q=all&p=all")
	ph.TestID("filter-sheet-button").Click()
	san_e2e.Expect(ph.TestID("sheet-period-field-received")).ToBeVisible()
	san_e2e.Expect(ph.TestID("sheet-period-year")).ToBeVisible()
	san_e2e.Expect(ph.Role("combobox", "Pilih tanggal")).ToBeVisible()
	san_e2e.Expect(ph.TestID("sheet-maker")).ToBeVisible()
	ph.TestID("sheet-period-field-received").Click()
	field = ph.Role("combobox", "Pilih tanggal")
	field.Fill(dateRangeText(came.AddDate(0, 0, -1), came.AddDate(0, 0, 1)))
	field.Press("Enter")
	ph.ExpectURL(`d=received`)
	ph.Press("Escape")
	san_e2e.Expect(ph.Text("/" + old.GetPoNo() + "/").First()).ToBeVisible()
	san_e2e.Expect(ph.Text("/" + draft.GetPoNo() + "/")).ToHaveCount(0)
	NoSideScroll(t, ph)
}

// acceptance: DATE-12
func TestV2Date_MovementsRange(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	prod := s.Product(t, "DM"+m, "Sabun Mandi "+m, "pcs", 4000)
	oldLot := stkLot(t, s, s.MainWarehouse, prod, "MOLD-"+m, "2099-12-31", 10, 2500)
	stkLot(t, s, s.MainWarehouse, prod, "MNEW-"+m, "2099-12-31", 7, 2500)
	ago := time.Now().AddDate(0, 0, -15)
	dateExec(t, s, "UPDATE stock_movements SET created_at = ? WHERE batch_id = ?", ago, oldLot.GetId())

	p := s.OwnerPage(t)
	p.Goto("/inventory/movements")
	list := p.TestID("movement-list")
	san_e2e.Expect(list).ToContainText("MNEW-" + m)
	san_e2e.Expect(p.Text("/" + "MOLD-" + m + "/")).ToHaveCount(0)
	datePick(p, "period", ago.AddDate(0, 0, -1), ago.AddDate(0, 0, 1))
	san_e2e.Expect(list).ToContainText("MOLD-" + m)
	san_e2e.Expect(p.Text("/" + "MNEW-" + m + "/")).ToHaveCount(0)

	ph := s.OwnerPage(t, Phone())
	ph.Goto("/inventory/movements")
	san_e2e.Expect(ph.TestID("movement-list")).ToContainText("MNEW-" + m)
	ph.TestID("filter-sheet-button").Click()
	san_e2e.Expect(ph.TestID("sheet-period-week")).ToBeVisible()
	field := ph.Role("combobox", "Pilih tanggal")
	field.Fill(dateRangeText(ago.AddDate(0, 0, -1), ago.AddDate(0, 0, 1)))
	field.Press("Enter")
	ph.Press("Escape")
	san_e2e.Expect(ph.TestID("movement-list")).ToContainText("MOLD-" + m)
	san_e2e.Expect(ph.Text("/" + "MNEW-" + m + "/")).ToHaveCount(0)
	NoSideScroll(t, ph)
}

// acceptance: DATE-13
func TestV2Date_BatchesReceivedAndExpiryRange(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	prod := s.Product(t, "DB"+m, "Susu Kotak "+m, "pcs", 6000)
	soon := time.Now().AddDate(0, 0, 20)
	far := time.Now().AddDate(2, 0, 0)
	a := stkLot(t, s, s.MainWarehouse, prod, "BA-"+m, soon.Format("2006-01-02"), 5, 4000) // received 40 days ago
	stkLot(t, s, s.MainWarehouse, prod, "BB-"+m, soon.Format("2006-01-02"), 5, 4000)      // received today
	stkLot(t, s, s.MainWarehouse, prod, "BC-"+m, far.Format("2006-01-02"), 5, 4000)       // received today, far expiry
	ago := time.Now().AddDate(0, 0, -40)
	dateExec(t, s, "UPDATE batches SET received_at = ? WHERE id = ?", ago, a.GetId())

	p := s.OwnerPage(t)
	p.Goto("/inventory/batches")
	list := p.TestID("batch-list")
	// Perlu tindakan (expiring within a month): A and B.
	san_e2e.Expect(list).ToContainText("BA-" + m)
	san_e2e.Expect(list).ToContainText("BB-" + m)
	san_e2e.Expect(p.Text("/" + "BC-" + m + "/")).ToHaveCount(0)
	san_e2e.Expect(p.TestID("batch-date")).ToContainText("Semua tanggal")

	// Diterima around 40 days ago: A alone, with a removable chip.
	p.TestID("batch-date").Click()
	p.TestID("batch-date-field-received").Click()
	p.TestID("batch-date-custom").Click()
	field := p.Role("combobox", "Pilih tanggal")
	field.Fill(dateRangeText(ago.AddDate(0, 0, -1), ago.AddDate(0, 0, 1)))
	field.Press("Enter")
	san_e2e.Expect(p.TestID("filter-chips")).ToContainText("Diterima:")
	san_e2e.Expect(list).ToContainText("BA-" + m)
	san_e2e.Expect(p.Text("/" + "BB-" + m + "/")).ToHaveCount(0)
	p.Role("button", "/^Hapus filter Diterima/").Click()
	san_e2e.Expect(list).ToContainText("BB-" + m)

	// Kedaluwarsa around the far date under Semua: C alone; under Perlu
	// tindakan nothing (the ranges do not meet).
	p.Role("radio", "/^Semua/").Click()
	p.TestID("batch-date").Click()
	p.TestID("batch-date-field-expiry").Click()
	p.TestID("batch-date-custom").Click()
	field = p.Role("combobox", "Pilih tanggal")
	field.Fill(dateRangeText(far.AddDate(0, 0, -2), far.AddDate(0, 0, 2)))
	field.Press("Enter")
	san_e2e.Expect(p.TestID("filter-chips")).ToContainText("Kedaluwarsa:")
	san_e2e.Expect(list).ToContainText("BC-" + m)
	san_e2e.Expect(p.Text("/" + "BA-" + m + "/")).ToHaveCount(0)
	p.Role("radio", "/^Perlu tindakan/").Click()
	san_e2e.Expect(p.Text("/" + "BC-" + m + "/")).ToHaveCount(0)
	san_e2e.Expect(p.Text("/" + "BA-" + m + "/")).ToHaveCount(0)

	// Phone: the filter sheet holds which date + Pilih tanggal.
	ph := s.OwnerPage(t, Phone())
	ph.Goto("/inventory/batches")
	ph.TestID("filter-sheet-button").Click()
	san_e2e.Expect(ph.TestID("sheet-batch-date-field-received")).ToBeVisible()
	field = ph.Role("combobox", "Pilih tanggal")
	field.Fill(dateRangeText(ago.AddDate(0, 0, -1), ago.AddDate(0, 0, 1)))
	field.Press("Enter")
	ph.Press("Escape")
	san_e2e.Expect(ph.TestID("batch-list")).ToContainText("BA-" + m)
	san_e2e.Expect(ph.Text("/" + "BB-" + m + "/")).ToHaveCount(0)
	NoSideScroll(t, ph)
}
