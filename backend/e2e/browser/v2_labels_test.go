package browser

import (
	"bytes"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
)

// Labels for many products at once and the QR mode (card CF3), frontend_v2:
// the products list's selection + Cetak label (n), and the product page's
// Cetak barcode dialog in QR mode. Helpers carry the prefix lbl.

// lblCatalog seeds n products named "<prefix> 01".."<prefix> NN" (the list
// sorts by name, 40 a page) and returns them in that order.
func lblCatalog(t *testing.T, s *Shop, prefix, sku string, n int) []*inventoryv1.Product {
	t.Helper()
	out := make([]*inventoryv1.Product, 0, n)
	for i := 1; i <= n; i++ {
		out = append(out, s.Product(t, fmt.Sprintf("%s-%02d", sku, i), fmt.Sprintf("%s %02d", prefix, i), "pcs", int64(1000+i)))
	}
	return out
}

// lblPick ticks a product's checkbox in the desktop table.
func lblPick(p *san_e2e.Page, name string) {
	p.TestID("data-row").Filter(name).TestID("row-checkbox").Click()
}

// lblCatchPrint keeps the A4 sheet's hidden print frame out of the page and
// stores what would print in window.__lblPrint.
func lblCatchPrint(p *san_e2e.Page) {
	p.Evaluate(`(() => {
		window.__lblPrint = "";
		const append = Node.prototype.appendChild;
		Node.prototype.appendChild = function (el) {
			if (el && el.getAttribute && el.getAttribute("data-testid") === "label-sheet-print") { window.__lblPrint = el.srcdoc; return el; }
			return append.call(this, el);
		};
		return true;
	})()`, nil)
}

// lblJob waits for one printer job; lblNoMoreJobs checks none follows.
func lblJob(t *testing.T, jobs <-chan []byte) []byte {
	t.Helper()
	select {
	case b := <-jobs:
		return b
	case <-time.After(20 * time.Second):
		t.Fatal("no job reached the printer")
		return nil
	}
}

func lblNoMoreJobs(t *testing.T, jobs <-chan []byte) {
	t.Helper()
	select {
	case b := <-jobs:
		t.Fatalf("a second printer job arrived (%d bytes): the selection must print as one job", len(b))
	case <-time.After(1500 * time.Millisecond):
	}
}

// acceptance: LABEL-11
func TestV2Labels_BulkA4QRAcrossPages(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	prods := lblCatalog(t, s, "Label Massal "+m, "LM", 42)
	a, b, c := prods[0], prods[1], prods[41] // two on page 1, one on page 2

	p := s.OwnerPage(t)
	p.Goto("/products")
	lblPick(p, a.GetName())
	lblPick(p, b.GetName())
	san_e2e.Expect(p.TestID("label-selected-count")).ToHaveText("2 dipilih")
	p.Role("button", "Halaman berikutnya").Click()
	san_e2e.Expect(p.TestID("data-row").Filter(c.GetName())).ToBeVisible()
	lblPick(p, c.GetName())
	san_e2e.Expect(p.TestID("label-selected-count")).ToHaveText("3 dipilih")
	// a search does not drop the picks either
	p.Placeholder("Cari nama atau SKU…").Fill(a.GetName())
	san_e2e.Expect(p.TestID("data-row")).ToHaveCount(1)
	san_e2e.Expect(p.TestID("label-selected-count")).ToHaveText("3 dipilih")
	san_e2e.Expect(p.TestID("label-print-selected")).ToHaveText("Cetak label (3)")
	time.Sleep(300 * time.Millisecond)
	stinShot(p, "labels-list-selection-1280")

	p.TestID("label-print-selected").Click()
	dlg := p.Role("dialog", "Cetak label")
	san_e2e.Expect(dlg.TestID("bulk-label-line")).ToHaveCount(3)
	san_e2e.Expect(dlg.TestID("label-preview")).ToHaveAttr("data-mode", "barcode")
	time.Sleep(500 * time.Millisecond)
	stinShot(p, "labels-dialog-barcode-1280")

	dlg.TestID("label-mode").Text("QR").Click()
	san_e2e.Expect(dlg.TestID("label-preview")).ToHaveAttr("data-mode", "qr")
	san_e2e.Expect(dlg).ToContainText("scanner 2D")
	dlg.TestID("label-destination").Text("Kertas A4").Click()
	dlg.TestID("bulk-label-copies").Fill("2")
	dlg.TestID("bulk-label-line").Filter(c.GetSku()).TestID("bulk-label-line-copies").Fill("3")
	san_e2e.Expect(dlg.TestID("bulk-label-total")).ToContainText("7")

	var preview struct{ Labels, QRs int }
	deadline := time.Now().Add(10 * time.Second)
	for {
		p.Evaluate(`(() => {
			const f = document.querySelector("[data-testid=label-sheet-preview]");
			const html = f ? f.getAttribute("srcdoc") || "" : "";
			return { Labels: html.split('<div class="label">').length - 1, QRs: html.split("data-qr=").length - 1 };
		})()`, &preview)
		if preview.Labels == 7 || time.Now().After(deadline) {
			break
		}
		time.Sleep(200 * time.Millisecond)
	}
	if preview.Labels != 7 || preview.QRs != 7 {
		t.Fatalf("sheet preview has %d labels, %d QR codes; want 7 and 7", preview.Labels, preview.QRs)
	}
	time.Sleep(500 * time.Millisecond)
	stinShot(p, "labels-dialog-qr-a4-1280")
	dlg.TestID("label-sheet-preview").ScrollIntoView()
	time.Sleep(500 * time.Millisecond)
	stinShot(p, "labels-a4-preview-qr-1280")

	lblCatchPrint(p)
	dlg.Role("button", "Cetak 7 label").Click()
	san_e2e.Expect(p.Role("dialog", "Cetak label")).ToHaveCount(0)
	var printed string
	p.Evaluate(`window.__lblPrint`, &printed)
	for _, want := range []struct {
		prod *inventoryv1.Product
		n    int
	}{{a, 2}, {b, 2}, {c, 3}} {
		if got := strings.Count(printed, `<div class="sku">`+want.prod.GetSku()+`</div>`); got != want.n {
			t.Errorf("%s: %d labels on the sheet, want %d", want.prod.GetSku(), got, want.n)
		}
	}
	if strings.Count(printed, `<div class="label">`) != 7 || !strings.Contains(printed, `data-mode="qr"`) {
		t.Fatalf("printed sheet:\n%.800s", printed)
	}
	// printing clears the selection
	san_e2e.Expect(p.TestID("label-bulk-bar")).ToHaveCount(0)

	// Phone: ticks on the cards, the bottom bulk bar, the same dialog.
	ph := s.OwnerPage(t, Phone())
	ph.Goto("/products")
	ph.TestID("data-card").Filter(a.GetName()).TestID("card-checkbox").Click()
	ph.TestID("data-card").Filter(b.GetName()).TestID("card-checkbox").Click()
	san_e2e.Expect(ph.TestID("label-bulk-bar")).ToContainText("2 dipilih")
	san_e2e.Expect(ph.TestID("page-fab")).ToHaveCount(0) // the + hides while rows are picked
	NoSideScroll(t, ph)
	time.Sleep(400 * time.Millisecond)
	stinShot(ph, "labels-list-selection-390")
	ph.TestID("label-print-selected").Click()
	pd := ph.Role("dialog", "Cetak label")
	san_e2e.Expect(pd.TestID("bulk-label-line")).ToHaveCount(2)
	NoSideScroll(t, ph)
	time.Sleep(600 * time.Millisecond)
	stinShot(ph, "labels-dialog-390")
}

// acceptance: LABEL-12
func TestV2Labels_BulkThermalOneJob(t *testing.T) {
	t.Parallel()
	addr, jobs := logoPrinter(t)
	s := NewShop(t, V2(), NetworkPrinter(addr))
	m := marker()
	a := s.Product(t, "TJ-1", "Termal Satu "+m, "tablet", 1500, Unit("strip", 10, 14000))
	b := s.Product(t, "TJ-2", "Termal Dua "+m, "pcs", 2500)

	p := s.OwnerPage(t)
	p.Goto("/products")
	lblPick(p, a.GetName())
	lblPick(p, b.GetName())
	p.TestID("label-print-selected").Click()
	dlg := p.Role("dialog", "Cetak label")
	dlg.TestID("label-mode").Text("Barcode").Click()
	dlg.TestID("label-destination").Text("Printer termal").Click()
	dlg.TestID("bulk-label-copies").Fill("2")
	// the strip product prints its strip price
	choose(dlg.TestID("bulk-label-line").Filter(a.GetSku()).TestID("bulk-label-unit"), "strip · Rp 14.000")
	dlg.Role("button", "Cetak 4 label").Click()
	san_e2e.Expect(p.Text("4 label (2 produk) dikirim ke printer")).ToBeVisible()

	job := lblJob(t, jobs)
	lblNoMoreJobs(t, jobs)
	if n := bytes.Count(job, []byte{0x1D, 'V', 1}); n != 4 {
		t.Errorf("job has %d labels (cuts), want 4", n)
	}
	if n := bytes.Count(job, []byte{0x1D, 'k', 73}); n != 4 {
		t.Errorf("job has %d barcodes, want 4", n)
	}
	out := string(job)
	if strings.Count(out, "Rp 14.000 / strip") != 2 || strings.Count(out, "Rp 2.500 / pcs") != 2 {
		t.Fatalf("job prices wrong:\n%q", out)
	}
}

// acceptance: LABEL-13
func TestV2Labels_CashierPrintsBulk(t *testing.T) {
	t.Parallel()
	addr, jobs := logoPrinter(t)
	s := NewShop(t, V2(), NetworkPrinter(addr))
	m := marker()
	a := s.Product(t, "KS-1", "Kasir Label Satu "+m, "pcs", 3000)
	b := s.Product(t, "KS-2", "Kasir Label Dua "+m, "pcs", 4000)
	u := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir Label "+m)

	p := s.Page(t, s.Login(t, u.Email, u.Password), s.MainWarehouse)
	p.Goto("/products")
	lblPick(p, a.GetName())
	lblPick(p, b.GetName())
	p.TestID("label-print-selected").Click()
	dlg := p.Role("dialog", "Cetak label")
	dlg.TestID("label-mode").Text("QR").Click()
	dlg.TestID("label-destination").Text("Printer termal").Click()
	dlg.Role("button", "Cetak 2 label").Click()
	san_e2e.Expect(p.Text("2 label (2 produk) dikirim ke printer")).ToBeVisible()

	job := lblJob(t, jobs)
	if bytes.Count(job, []byte{0x1D, 'k', 73}) != 0 || bytes.Count(job, []byte{0x1D, 'v', '0', 0}) < 2 {
		t.Fatalf("QR job should carry rasters and no barcode")
	}
	if !strings.Contains(string(job), a.GetSku()) || !strings.Contains(string(job), b.GetSku()) {
		t.Fatalf("job lacks the SKUs under the QR codes")
	}
}

// acceptance: LABEL-14
func TestV2Label_SingleProductQRMode(t *testing.T) {
	t.Parallel()
	addr, jobs := logoPrinter(t)
	s := NewShop(t, V2(), NetworkPrinter(addr))
	m := marker()
	prod := s.Product(t, "QR-"+m, "Label QR "+m, "tablet", 1500, Unit("strip", 10, 14000))

	p := s.OwnerPage(t)
	p.Goto("/products/" + prod.GetId())
	p.Role("button", "Cetak barcode").First().Click()
	dlg := p.Role("dialog", "Cetak label barcode")
	san_e2e.Expect(dlg.TestID("label-preview")).ToHaveAttr("data-mode", "barcode")
	dlg.TestID("label-mode").Text("QR").Click()
	san_e2e.Expect(dlg.TestID("label-preview")).ToHaveAttr("data-mode", "qr")
	san_e2e.Expect(dlg.TestID("label-preview").CSS("svg[data-qr]")).ToHaveCount(1)
	san_e2e.Expect(dlg.TestID("label-preview")).ToContainText(prod.GetSku())
	san_e2e.Expect(dlg).ToContainText("scanner 2D")
	time.Sleep(500 * time.Millisecond)
	stinShot(p, "label-single-qr-1280")
	dlg.TestID("label-copies").Fill("2")
	dlg.Role("button", "Cetak").Click()
	san_e2e.Expect(p.Role("dialog", "Cetak label barcode")).ToHaveCount(0)

	job := lblJob(t, jobs)
	if bytes.Count(job, []byte{0x1D, 'k', 73}) != 0 || bytes.Count(job, []byte{0x1D, 'V', 1}) != 2 {
		t.Fatalf("want 2 QR labels and no barcode")
	}
	// the dialog remembers QR in this browser
	p.Role("button", "Cetak barcode").First().Click()
	san_e2e.Expect(p.Role("dialog", "Cetak label barcode").TestID("label-preview")).ToHaveAttr("data-mode", "qr")
}

// acceptance: LABEL-17
func TestV2Label_LongSkuRefusedOnReceiptPaper(t *testing.T) {
	t.Parallel()
	addr, jobs := logoPrinter(t)
	s := NewShop(t, V2(), NetworkPrinter(addr))
	sku := "PANJANG-" + marker() + "-SEKALI"
	prod := s.Product(t, sku, "Label Panjang "+marker(), "pcs", 2000)

	p := s.OwnerPage(t)
	p.Goto("/products/" + prod.GetId())
	p.Role("button", "Cetak barcode").First().Click()
	dlg := p.Role("dialog", "Cetak label barcode")
	dlg.TestID("label-destination").Text("Printer termal").Click()
	dlg.Role("button", "Cetak").Click()
	// Refused with a print title and the paper in millimetres (58 mm = the
	// 32-character receipt width), never "kertas 32 mm"; the dialog stays open.
	san_e2e.Expect(p.Text("Label tidak dapat dicetak").First()).ToBeVisible()
	san_e2e.Expect(p.Text("/kertas 58 mm/").First()).ToBeVisible()
	san_e2e.Expect(dlg).ToBeVisible()
	select {
	case b := <-jobs:
		t.Fatalf("a refused label reached the printer (%d bytes)", len(b))
	case <-time.After(1500 * time.Millisecond):
	}
}
