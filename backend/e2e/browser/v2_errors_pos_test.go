package browser

import (
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"github.com/wargasipil/san_e2e"
	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"
)

// Typed errors in the till and the order page (card E2, docs/errors.md): a
// sale the server refuses says why with its data, in the shop's words: the
// product, what is left and in which unit, since when it expired, the
// prescription it needs, the refund window's last day.

// errDB opens the shop's SQLite file for the rare past no RPC can make
// (an expired lot, a sale completed last week, a flag flipped mid-session).
func errDB(t *testing.T, s *Shop) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open("file:"+s.DBPath+"?_pragma=busy_timeout(5000)"), &gorm.Config{Logger: gormlogger.Default.LogMode(gormlogger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if sqlDB, err := db.DB(); err == nil {
			_ = sqlDB.Close()
		}
	})
	return db
}

// errAddToCart puts one of sku in the till's cart (desktop) and raises it to qty.
func errAddToCart(p *san_e2e.Page, sku, unit string, qty int) {
	search := p.TestID("pos-search")
	search.Fill(sku)
	san_e2e.Expect(p.TestID("result-" + sku + "-" + unit)).ToBeVisible()
	search.Press("Enter")
	san_e2e.Expect(p.TestID("line-" + sku)).ToBeVisible()
	for i := 1; i < qty; i++ {
		p.TestID("step-" + sku + "-more").Click()
	}
}

// errPayCash pays the cart in cash with paid rupiah handed over.
func errPayCash(p *san_e2e.Page, paid string) {
	p.TestID("pay-cash").Click()
	p.TestID("pos-paid").Fill(paid)
	p.TestID("pos-finish").Click()
}

// Paying for more than the shelf holds is refused with the product, what is
// left and the unit; the sale stays open (desktop and phone).
// acceptance: ERR-22
func TestV2Errors_PosShortStockSaysWhatIsLeft(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	pct := s.Product(t, "PC"+m, "Paracetamol 500 "+m, "strip", 4500)
	s.Stock(t, pct, "LP"+m, 3, 3000)
	want := "Stok Paracetamol 500 " + m + " tinggal 3 strip, diminta 5 strip"

	p := s.OwnerPage(t)
	p.Goto("/pos")
	errAddToCart(p, pct.GetSku(), "strip", 5)
	san_e2e.Expect(p.TestID("total-total")).ToContainText("/" + rp(22500) + "/")
	errPayCash(p, "50000")
	san_e2e.Expect(p.Text(want).First()).ToBeVisible()
	san_e2e.Expect(p.TestID("pos-done")).ToHaveCount(0)
	time.Sleep(time.Second) // the toast's slide-in, for the screenshot
	errShot(p, "err-pos-short-stock-1280")

	// Phone: the cart sheet's Bayar.
	ph := s.OwnerPage(t, Phone())
	ph.Goto("/pos")
	search := ph.TestID("pos-search")
	search.Fill(pct.GetSku())
	ph.TestID("add-" + pct.GetSku() + "-strip").Click()
	ph.TestID("pos-cart-bar").Click()
	sheet := ph.TestID("pos-cart-sheet")
	san_e2e.Expect(sheet).ToBeVisible()
	for i := 1; i < 5; i++ {
		sheet.TestID("step-" + pct.GetSku() + "-more").Click()
	}
	san_e2e.Expect(sheet.TestID("total-total")).ToContainText("/" + rp(22500) + "/")
	sheet.TestID("pay-cash").Click()
	sheet.TestID("pos-paid").Fill("50000")
	sheet.TestID("pos-finish").Click()
	san_e2e.Expect(ph.Text(want).First()).ToBeVisible()
	NoSideScroll(t, ph)
	time.Sleep(time.Second)
	errShot(ph, "err-pos-short-stock-390")
}

// An expired lot is never sold: the refusal says how much is still sellable,
// how much expired and since when.
// acceptance: ERR-23
func TestV2Errors_PosExpiredLotSaysSinceWhen(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("pharmacy"))
	m := marker()
	amox := s.Product(t, "AM"+m, "Amoxicillin "+m, "strip", 12000)
	s.Stock(t, amox, "OK"+m, 2, 8000)
	s.Stock(t, amox, "EX"+m, 3, 8000)
	expired := time.Now().AddDate(0, 0, -5)
	day := time.Date(expired.Year(), expired.Month(), expired.Day(), 0, 0, 0, 0, time.UTC)
	if err := errDB(t, s).Exec(`UPDATE batches SET expiry_date = ? WHERE batch_number = ?`, day, "EX"+m).Error; err != nil {
		t.Fatal(err)
	}

	p := s.OwnerPage(t)
	p.Goto("/pos")
	errAddToCart(p, amox.GetSku(), "strip", 4)
	errPayCash(p, "100000")
	msg := p.Text("/^Stok Amoxicillin " + m + " tinggal 2 strip yang bisa dijual; 3 strip lagi sudah kedaluwarsa \\(.+\\)\\. Diminta 4 strip\\./").First()
	san_e2e.Expect(msg).ToBeVisible()
	san_e2e.Expect(msg).ToContainText(idDate(day))
	time.Sleep(time.Second)
	errShot(p, "err-pos-expired-1280")

	ph := s.OwnerPage(t, Phone())
	ph.Goto("/pos")
	ph.TestID("pos-search").Fill(amox.GetSku())
	ph.TestID("add-" + amox.GetSku() + "-strip").Click()
	ph.TestID("pos-cart-bar").Click()
	sheet := ph.TestID("pos-cart-sheet")
	for i := 1; i < 4; i++ {
		sheet.TestID("step-" + amox.GetSku() + "-more").Click()
	}
	sheet.TestID("pay-cash").Click()
	sheet.TestID("pos-paid").Fill("100000")
	sheet.TestID("pos-finish").Click()
	san_e2e.Expect(ph.Text("/3 strip lagi sudah kedaluwarsa/").First()).ToBeVisible()
	NoSideScroll(t, ph)
	time.Sleep(time.Second)
	errShot(ph, "err-pos-expired-390")
}

// idDate is how frontend_v2 shows a date in Indonesian ("18 Des 2026").
func idDate(d time.Time) string {
	months := []string{"Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"}
	return time.Date(d.Year(), d.Month(), d.Day(), 0, 0, 0, 0, time.Local).Format("2") + " " + months[d.Month()-1] + " " + d.Format("2006")
}

// A medicine that became prescription-only while the till was open is
// refused by the server, naming it.
// acceptance: ERR-24
func TestV2Errors_PosPrescriptionRequiredNamesTheMedicine(t *testing.T) {
	t.Parallel()
	s := sellPharmacy(t)
	m := marker()
	cef := s.Product(t, "CF"+m, "Cefadroxil "+m, "strip", 15000)
	s.Stock(t, cef, "LC"+m, 10, 9000)

	p := s.OwnerPage(t)
	p.Goto("/pos")
	errAddToCart(p, cef.GetSku(), "strip", 1)
	// The catalog changes behind the till's back.
	if err := errDB(t, s).Exec(`UPDATE products SET prescription_required = ? WHERE id = ?`, true, cef.GetId()).Error; err != nil {
		t.Fatal(err)
	}
	p.TestID("step-" + cef.GetSku() + "-more").Click()
	san_e2e.Expect(p.Text("Cefadroxil " + m + " wajib dengan resep. Lampirkan resep dulu.").First()).ToBeVisible()
	time.Sleep(time.Second)
	errShot(p, "err-pos-rx-required-1280")
	san_e2e.Expect(p.Text("/requires a prescription|attach one/")).ToHaveCount(0)
}

// A refund after the window is refused with the sale, its completion day and
// the last day a refund was possible.
// acceptance: ERR-25
func TestV2Errors_RefundWindowPassedSaysTheLastDay(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	teh := s.Product(t, "TH"+m, "Teh Botol "+m, "botol", 5000)
	s.Stock(t, teh, "LT"+m, 10, 3000)
	sale := sellCashSale(t, s, 1, teh)

	for _, phone := range []bool{false, true} {
		var p *san_e2e.Page
		if phone {
			p = s.OwnerPage(t, Phone())
		} else {
			p = s.OwnerPage(t)
		}
		// Completed today: the page offers Refund.
		db := errDB(t, s)
		now := time.Now()
		if err := db.Exec(`UPDATE sales SET completed_at = ? WHERE id = ?`, now, sale.GetId()).Error; err != nil {
			t.Fatal(err)
		}
		p.Goto("/orders/" + sale.GetId())
		san_e2e.Expect(p.Role("heading", sale.GetSaleNo()).First()).ToBeVisible()
		if phone {
			p.TestID("top-more").Click()
		} else {
			p.Role("button", "Aksi lain").Click()
		}
		p.Role("menuitem", "Refund").Click()
		dlg := p.Role("dialog", "Refund "+sale.GetSaleNo())
		san_e2e.Expect(dlg).ToBeVisible()
		// ...while the dialog is open, the sale turns ten days old.
		done := now.AddDate(0, 0, -10)
		if err := db.Exec(`UPDATE sales SET completed_at = ? WHERE id = ?`, done, sale.GetId()).Error; err != nil {
			t.Fatal(err)
		}
		dlg.TestID("refund-reason").Fill("Kemasan rusak")
		dlg.Role("button", "Refund").Click()
		want := "Batas pengembalian sudah lewat: " + sale.GetSaleNo() + " selesai " + idDate(done) +
			", pengembalian hanya sampai " + idDate(done.AddDate(0, 0, 7)) + " (7 hari)"
		san_e2e.Expect(p.Text(want).First()).ToBeVisible()
		time.Sleep(time.Second)
		if phone {
			NoSideScroll(t, p)
			errShot(p, "err-refund-window-390")
		} else {
			errShot(p, "err-refund-window-1280")
		}
	}
}
