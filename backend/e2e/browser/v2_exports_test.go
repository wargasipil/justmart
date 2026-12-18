package browser

import (
	"context"
	"strconv"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	purchasingv1 "github.com/justmart/backend/gen/purchasing_iface/v1"
)

// Exports and labels, frontend_v2: the products list's Ekspor CSV, Kolom and
// Satuan stok, the Mutasi stok and Pindah stok CSV, and the A4 barcode label
// sheet. Helpers: prefix exp.

// expCatchFiles makes the page hand every downloaded file to the test
// instead of the browser: lib/csv's downloadCsv makes a Blob URL and clicks a
// download link.
func expCatchFiles(p *san_e2e.Page) {
	p.Evaluate(`(() => {
		window.__expFiles = [];
		const make = URL.createObjectURL.bind(URL);
		URL.createObjectURL = (b) => { window.__expFiles.push({ blob: b, name: "" }); return make(b); };
		const click = HTMLAnchorElement.prototype.click;
		HTMLAnchorElement.prototype.click = function () {
			if (this.download) { const f = window.__expFiles[window.__expFiles.length - 1]; if (f) f.name = this.download; return; }
			return click.call(this);
		};
		return true;
	})()`, nil)
}

// expFile waits for the n-th downloaded file (1-based) and returns its name
// and text.
func expFile(t *testing.T, p *san_e2e.Page, n int) (name, text string) {
	t.Helper()
	deadline := time.Now().Add(15 * time.Second)
	for {
		var got struct {
			Count      int
			Name, Text string
		}
		p.Evaluate(`(async () => {
			const files = window.__expFiles || [];
			const f = files[`+strconv.Itoa(n-1)+`];
			return { Count: files.length, Name: f ? f.name : "", Text: f ? await f.blob.text() : "" };
		})()`, &got)
		if got.Count >= n && got.Name != "" {
			return got.Name, got.Text
		}
		if time.Now().After(deadline) {
			t.Fatalf("no downloaded file #%d (have %d)", n, got.Count)
		}
		time.Sleep(200 * time.Millisecond)
	}
}

// expReceived gives p a delivered restock order from sup (qty base units at
// cost per unit), so its "last restock" fields are set.
func expReceived(t *testing.T, s *Shop, p *inventoryv1.Product, sup *inventoryv1.Supplier, qty int32, cost int64, batch string) {
	t.Helper()
	ctx := context.Background()
	o := rpc(s.As.POs.CreatePurchaseOrder(ctx, connect.NewRequest(&purchasingv1.CreatePurchaseOrderRequest{
		SupplierId: sup.GetId(),
		Items:      []*purchasingv1.PurchaseOrderItemInput{{ProductId: p.GetId(), OrderedQty: qty, PackCostPrice: cost}},
	}))).Must(t, "CreatePurchaseOrder").GetOrder()
	rpc(s.As.POs.SendPurchaseOrder(ctx, connect.NewRequest(&purchasingv1.SendPurchaseOrderRequest{Id: o.GetId()}))).Must(t, "SendPurchaseOrder")
	rpc(s.As.Receipts.CreateReceipt(ctx, connect.NewRequest(&purchasingv1.CreateReceiptRequest{
		PurchaseOrderId: o.GetId(),
		Lines: []*purchasingv1.ReceiveLineInput{{
			PurchaseOrderItemId: o.GetItems()[0].GetId(), Qty: qty, UnitCostPrice: cost, BatchNumber: batch, ExpiryDate: "2099-12-31",
		}},
	}))).Must(t, "CreateReceipt")
}

// acceptance: EXPORT-3, PRODCOL-3
func TestV2Exports_ProductsCsvColumnsAndUnits(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	sup := s.Supplier(t, "EX"+m[len(m)-4:], "PBF Ekspor "+m)
	tab := s.Product(t, "TB"+m, "Tablet Ekspor "+m, "tablet", 1000, Unit("strip", 10, 9000))
	air := s.Product(t, "AR"+m, "Air Ekspor "+m, "botol", 4000)
	s.Product(t, "LN"+m[len(m)-3:], "Lain Sendiri", "pcs", 500) // not matched by the search
	s.Stock(t, tab, "S1-"+m, 125, 600)
	s.Stock(t, air, "S2-"+m, 7, 2500)
	expReceived(t, s, tab, sup, 20, 700, "RC-"+m)

	p := s.OwnerPage(t)
	p.Goto("/products?q=" + m)
	row := p.Role("row", "").Filter(tab.GetName())
	san_e2e.Expect(row).ToContainText("145")
	// The old list's default columns are back; the restock group starts hidden.
	san_e2e.Expect(p.CSS("th").Filter("/^Dipesan$/")).ToBeVisible()
	san_e2e.Expect(p.CSS("th").Filter("/^Opname terakhir$/")).ToBeVisible()
	san_e2e.Expect(p.CSS("th").Filter("/^Pemasok terakhir$/")).ToHaveCount(0)

	// "..." > Kolom: the last supplier; > Satuan stok: tablets read in strips.
	p.TestID("table-menu").Click()
	p.Role("menuitemcheckbox", "Pemasok terakhir").Click()
	p.Role("menuitemradio", "strip").Click()
	stinShot(p, "products-table-menu-1280")
	p.Press("Escape")
	san_e2e.Expect(p.CSS("th").Filter("/^Pemasok terakhir$/")).ToBeVisible()
	san_e2e.Expect(row).ToContainText(sup.GetName())
	san_e2e.Expect(row).ToContainText("14 strip + 5 tablet")
	// A product with no strip keeps its own unit.
	san_e2e.Expect(p.Role("row", "").Filter(air.GetName())).ToContainText("7")
	stinShot(p, "products-columns-units-1280")

	// Both choices stay after a reload.
	p.Reload()
	san_e2e.Expect(p.CSS("th").Filter("/^Pemasok terakhir$/")).ToBeVisible()
	san_e2e.Expect(p.Role("row", "").Filter(tab.GetName())).ToContainText("14 strip + 5 tablet")

	// Ekspor CSV: every product the search matches, the old twelve columns.
	expCatchFiles(p)
	p.TestID("table-menu").Click()
	p.Role("menuitem", "Ekspor CSV").Click()
	san_e2e.Expect(p.Text("2 produk diekspor")).ToBeVisible()
	name, text := expFile(t, p, 1)
	if !strings.HasPrefix(name, "produk-") || !strings.HasSuffix(name, ".csv") {
		t.Fatalf("export file name %q", name)
	}
	lines := strings.Split(strings.TrimPrefix(text, "\ufeff"), "\n")
	if lines[0] != "SKU,Nama,Satuan,Harga satuan (IDR),Siap,Dipesan,Opname terakhir,Harga restok,Qty restok,Diskon restok,Restok tiba,Pemasok terakhir" {
		t.Fatalf("export header %q", lines[0])
	}
	if len(lines) != 3 || !strings.Contains(text, `"=""TB`+m+`"""`) || !strings.Contains(text, tab.GetName()+",tablet,1000,145,0,") ||
		!strings.Contains(text, sup.GetName()) || !strings.Contains(text, air.GetName()+",botol,4000,7,0,") || strings.Contains(text, "Lain Sendiri") {
		t.Fatalf("export rows:\n%s", text)
	}

	// Phone: the filter sheet holds the stock unit and the export.
	ph := s.OwnerPage(t, Phone())
	ph.Goto("/products?q=" + m)
	san_e2e.Expect(ph.TestID("table-menu")).ToHaveCount(0)
	san_e2e.Expect(ph.TestID("filter")).ToHaveCount(0)
	ph.TestID("filter-sheet-button").Click()
	ph.TestID("sheet-unit-tablet").Role("button", "strip").Click()
	time.Sleep(500 * time.Millisecond) // let the sheet / segment animation settle for the shot
	stinShot(ph, "products-filter-sheet-390")
	ph.TestID("filter-sheet-done").Click()
	san_e2e.Expect(ph.Text("14 strip + 5 tablet").First()).ToBeVisible()
	NoSideScroll(t, ph)
	time.Sleep(500 * time.Millisecond) // let the sheet / segment animation settle for the shot
	stinShot(ph, "products-units-390")
	expCatchFiles(ph)
	ph.TestID("filter-sheet-button").Click()
	ph.TestID("sheet-action-export").Click()
	if _, text := expFile(t, ph, 1); !strings.Contains(text, tab.GetName()) {
		t.Fatalf("phone export:\n%s", text)
	}
}

// acceptance: EXPORT-5, EXPORT-8
func TestV2Exports_MovementsAndTransfersCsv(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	w2 := s.Warehouse(t, "CB"+m[len(m)-4:], "Cabang Ekspor "+m)
	prod := s.Product(t, "MV"+m, "Sirup Ekspor "+m, "botol", 15000)
	lot := stkLot(t, s, s.MainWarehouse, prod, "LT-"+m, "2099-12-31", 30, 9000)
	tr := stkTransfer(t, s, s.MainWarehouse, w2.ID, lot.GetId(), 12, "Isi cabang "+m)

	p := s.OwnerPage(t)
	p.Goto("/inventory/movements")
	san_e2e.Expect(p.CSS("[data-testid=movement-list]").Text(prod.GetName()).First()).ToBeVisible()
	expCatchFiles(p)
	p.TestID("table-menu").Click()
	p.Role("menuitem", "Ekspor CSV").Click()
	san_e2e.Expect(p.Text("/^\\d+ mutasi diekspor$/")).ToBeVisible()
	name, text := expFile(t, p, 1)
	if !strings.HasPrefix(name, "mutasi-stok-") {
		t.Fatalf("movements file name %q", name)
	}
	if !strings.HasPrefix(strings.TrimPrefix(text, "\ufeff"), "Waktu,Produk,SKU,No. batch,Kedaluwarsa,Gudang,Jenis,Jumlah,Satuan,Sisa setelahnya,Oleh,Catatan") ||
		!strings.Contains(text, prod.GetName()) || !strings.Contains(text, "Pindah keluar,-12,botol,18,") || !strings.Contains(text, `"=""LT-`+m+`"""`) {
		t.Fatalf("movements export:\n%s", text)
	}
	stinShot(p, "movements-export-1280")

	// Pindah stok: the finished transfers with what was moved.
	p.Goto("/inventory/transfers")
	san_e2e.Expect(p.Text(tr.GetTransferNo()).First()).ToBeVisible()
	expCatchFiles(p) // a new page load: hook the downloads again
	p.TestID("table-menu").Click()
	p.Role("menuitem", "Ekspor CSV").Click()
	san_e2e.Expect(p.Text("1 transfer diekspor")).ToBeVisible()
	name, text = expFile(t, p, 1)
	if !strings.HasPrefix(name, "pindah-stok-") ||
		!strings.HasPrefix(strings.TrimPrefix(text, "\ufeff"), "No. transfer,Waktu,Dari gudang,Ke gudang,Jumlah item,Total dipindah,Barang,Catatan,No. permintaan,Dicatat oleh") ||
		!strings.Contains(text, tr.GetTransferNo()) || !strings.Contains(text, w2.Name) ||
		!strings.Contains(text, ",1,12,"+prod.GetName()+" (LT-"+m+") × 12,Isi cabang "+m) {
		t.Fatalf("transfers export %q:\n%s", name, text)
	}
	stinShot(p, "transfers-export-1280")

	// A waiting-requests chip has no export (it exports transfers only).
	p.Goto("/inventory/transfers?q=requested")
	san_e2e.Expect(p.TestID("table-menu")).ToHaveCount(0)

	// Phone: the export sits in the filter sheet.
	ph := s.OwnerPage(t, Phone())
	ph.Goto("/inventory/movements")
	san_e2e.Expect(ph.CSS("[data-testid=movement-list]").Text("/"+prod.GetName()+"/").First()).ToBeVisible()
	expCatchFiles(ph)
	ph.TestID("filter-sheet-button").Click()
	time.Sleep(500 * time.Millisecond) // let the sheet / segment animation settle for the shot
	stinShot(ph, "movements-filter-sheet-390")
	// The sheet body scrolls; the actions section is last, under the sticky
	// footer once Periode grew a Pilih tanggal field (P4).
	ph.Evaluate(`document.querySelector('[data-testid=sheet-action-export]').scrollIntoView({block: "center"})`, nil)
	ph.TestID("sheet-action-export").Click()
	if _, text := expFile(t, ph, 1); !strings.Contains(text, prod.GetName()) {
		t.Fatalf("phone movements export:\n%s", text)
	}
	NoSideScroll(t, ph)
	ph.Goto("/inventory/transfers")
	san_e2e.Expect(ph.Text(tr.GetTransferNo()).First()).ToBeVisible()
	ph.TestID("filter-sheet-button").Click()
	san_e2e.Expect(ph.TestID("sheet-action-export")).ToBeVisible()

	// A cashier only asks for stock: no transfer export.
	u := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir Ekspor "+m)
	cp := s.Page(t, s.Login(t, u.Email, u.Password), s.MainWarehouse)
	cp.Goto("/inventory/transfers")
	san_e2e.Expect(cp.Role("heading", "Pindah stok").First()).ToBeVisible()
	san_e2e.Expect(cp.TestID("table-menu")).ToHaveCount(0)
}

// acceptance: LABEL-3
func TestV2Label_A4SheetPreviewAndPrint(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	prod := s.Product(t, "LB-"+m, "Label Uji "+m, "tablet", 1500, Unit("strip", 10, 14000))

	p := s.OwnerPage(t)
	p.Goto("/products/" + prod.GetId())
	p.Role("button", "Cetak barcode").First().Click()
	dlg := p.Role("dialog", "Cetak label barcode")
	// The thermal printer stays the default, with a preview of one label.
	san_e2e.Expect(dlg.TestID("label-preview")).ToContainText(prod.GetName())
	san_e2e.Expect(dlg.TestID("label-preview").CSS("svg")).ToHaveCount(1)
	dlg.TestID("label-destination").Text("Kertas A4").Click()
	dlg.TestID("label-copies").Fill("7")
	dlg.TestID("label-columns").Fill("3")
	san_e2e.Expect(dlg.TestID("label-preview-title")).ToContainText("7 label, 3 per baris, 3 baris")
	var preview struct{ Labels, Svgs int }
	deadline := time.Now().Add(10 * time.Second)
	for {
		p.Evaluate(`(() => {
			const f = document.querySelector("[data-testid=label-sheet-preview]");
			const html = f ? f.getAttribute("srcdoc") || "" : "";
			return { Labels: html.split('<div class="label">').length - 1, Svgs: html.split("<svg").length - 1 };
		})()`, &preview)
		if preview.Labels == 7 || time.Now().After(deadline) {
			break
		}
		time.Sleep(200 * time.Millisecond)
	}
	if preview.Labels != 7 || preview.Svgs != 7 {
		t.Fatalf("sheet preview has %d labels, %d barcodes; want 7", preview.Labels, preview.Svgs)
	}
	stinShot(p, "label-a4-1280")

	// Cetak hands the sheet to the browser's print dialog (a hidden frame);
	// the test keeps the frame out of the page and reads what would print.
	p.Evaluate(`(() => {
		window.__expPrint = "";
		const append = Node.prototype.appendChild;
		Node.prototype.appendChild = function (el) {
			if (el && el.getAttribute && el.getAttribute("data-testid") === "label-sheet-print") { window.__expPrint = el.srcdoc; return el; }
			return append.call(this, el);
		};
		return true;
	})()`, nil)
	dlg.Role("button", "Cetak").Click()
	san_e2e.Expect(p.Role("dialog", "Cetak label barcode")).ToHaveCount(0)
	var printed string
	p.Evaluate(`window.__expPrint`, &printed)
	if strings.Count(printed, `<div class="label">`) != 7 || !strings.Contains(printed, "Label Uji "+m) || !strings.Contains(printed, "/ tablet") {
		t.Fatalf("printed sheet:\n%.600s", printed)
	}

	// Phone: the same dialog, nothing wider than the screen.
	ph := s.OwnerPage(t, Phone())
	ph.Goto("/products/" + prod.GetId() + "?tab=label")
	ph.Role("button", "Cetak barcode").First().Click()
	pd := ph.Role("dialog", "Cetak label barcode")
	pd.TestID("label-destination").Text("Kertas A4").Click()
	san_e2e.Expect(pd.TestID("label-sheet-preview")).ToBeVisible()
	NoSideScroll(t, ph)
	time.Sleep(500 * time.Millisecond) // let the sheet / segment animation settle for the shot
	stinShot(ph, "label-a4-390")
}
