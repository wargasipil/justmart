package browser

import (
	"context"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
)

// Stock in without a purchase order, frontend_v2: the 3-step import dialog
// (products and opening stock), Tambah batch, Koreksi stok, adding lots to a
// running opname, and the first day's empty lists. Helpers: prefix stin.

// stinUpload puts a file into the open import dialog's file input, the way a
// pick or a drop does (san_e2e has no file chooser).
func stinUpload(p *san_e2e.Page, name, content string) {
	san_e2e.Expect(p.TestID("import-drop")).ToBeVisible()
	var ok bool
	p.Evaluate(`(() => {
		const input = document.querySelector("[data-testid=import-input]");
		if (!input) return false;
		const dt = new DataTransfer();
		dt.items.add(new File([`+strconv.Quote(content)+`], `+strconv.Quote(name)+`, { type: "text/csv" }));
		input.files = dt.files;
		input.dispatchEvent(new Event("change", { bubbles: true }));
		return true;
	})()`, &ok)
	if !ok {
		p.T().Fatalf("no import file input on the page")
	}
	san_e2e.Expect(p.TestID("import-file-name")).ToContainText(name)
}

// stinShot saves a screenshot for the card's report (the run folder, or the
// package's artifacts folder in a plain go test run).
func stinShot(p *san_e2e.Page, name string) {
	dir := os.Getenv("JUSTMART_E2E_SHOTS")
	if dir == "" {
		dir = filepath.Join("e2e-artifacts", "shots")
	}
	_ = os.MkdirAll(dir, 0o755)
	p.Screenshot(filepath.Join(dir, name+".png"))
}

// stinProduct reads a product by SKU (exact).
func stinProduct(t *testing.T, s *Shop, sku string) *inventoryv1.Product {
	t.Helper()
	r := rpc(s.As.Products.ListProducts(context.Background(), connect.NewRequest(&inventoryv1.ListProductsRequest{Query: sku, Limit: 10}))).Must(t, "ListProducts")
	for _, p := range r.GetProducts() {
		if p.GetSku() == sku {
			return p
		}
	}
	return nil
}

// acceptance: FIRSTDAY-1, FIRSTDAY-2, IMPORT-8
func TestV2StockIn_FirstDayAndProductImport(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()

	// A new shop: the lists say how to fill them, not "change the filter".
	p := s.OwnerPage(t)
	p.Goto("/products")
	first := p.TestID("products-first-empty")
	san_e2e.Expect(first).ToContainText("Belum ada produk")
	san_e2e.Expect(first.Role("button", "Impor")).ToBeVisible()
	san_e2e.Expect(first.Role("button", "Tambah Produk")).ToBeVisible()
	p.Goto("/customers")
	san_e2e.Expect(p.Text("Belum ada pelanggan")).ToBeVisible()
	san_e2e.Expect(p.Text("/^Tambah pelanggan pertama/")).ToBeVisible()

	// One product exists; the file re-imports it with a new price, adds one
	// and has a row without a SKU.
	aqua := "AQ" + m
	mie := "MIE" + m
	s.Product(t, aqua, "Aqua 600 ml", "botol", 4000)
	p.Goto("/products")
	p.Role("button", "Impor").First().Click()
	stinUpload(p, "produk.csv", "sku,nama,satuan,harga,satuan_lain\n"+
		mie+",Indomie Goreng,pcs,3500,dus:40:128000\n"+
		aqua+",Aqua 600 ml,botol,4500,\n"+
		",Tanpa SKU,pcs,1000,\n")
	p.TestID("import-next").Click()

	san_e2e.Expect(p.TestID("import-row-2")).ToContainText("Baru")
	san_e2e.Expect(p.TestID("import-row-3")).ToContainText("Ubah harga")
	san_e2e.Expect(p.TestID("import-row-4")).ToContainText("sku, nama dan satuan wajib diisi")
	san_e2e.Expect(p.TestID("import-run")).ToContainText("Impor 2 produk")
	stinShot(p, "import-products-check-1280")
	p.TestID("import-run").Click()

	san_e2e.Expect(p.TestID("import-created")).ToHaveText("1")
	san_e2e.Expect(p.TestID("import-updated")).ToHaveText("1")
	san_e2e.Expect(p.TestID("import-skippedTile")).ToHaveText("1")
	p.TestID("import-done").Click()
	san_e2e.Expect(p.Text("Indomie Goreng").First()).ToBeVisible()

	if got := stinProduct(t, s, aqua); got == nil || got.GetUnitPrice() != 4500 {
		t.Fatalf("re-import did not update the price by SKU: %v", got)
	}
	if got := stinProduct(t, s, mie); got == nil || len(got.GetUnits()) != 2 {
		t.Fatalf("new product with its dus unit not created: %v", got)
	}
}

// acceptance: IMPORT-9, ADDBATCH-2, IMPORT-13
func TestV2StockIn_StockImportAndAddBatch(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	teh := s.Product(t, "TEH"+m, "Teh Kotak "+m, "kotak", 4500, Unit("pak", 6, 25000))
	tok := stkAdmin(t, s, "Admin "+m)
	lotImp, lotAdd := "TI-"+m, "TB-"+m

	p := s.Page(t, tok, s.MainWarehouse)
	p.Goto("/inventory/batches")
	p.TestID("stock-import").Click()
	stinUpload(p, "stok.csv", "sku,jumlah,satuan,modal,no_batch,kedaluwarsa\n"+
		teh.GetSku()+",2,pak,3600,"+lotImp+",12/2030\n"+
		"NOPE"+m+",5,,,,\n")
	p.TestID("import-next").Click()
	san_e2e.Expect(p.TestID("import-row-2")).ToContainText("Baru")
	// The row names the SKU nobody has (its typed error, card E3).
	san_e2e.Expect(p.TestID("import-row-3")).ToContainText("Tidak ada produk dengan SKU NOPE" + m)
	// A batch number stays on one line (an ellipsis + the whole code as a
	// tooltip when it is too long), never broken mid-code.
	code := p.TestID("import-row-2").CSS(`[title="` + lotImp + `"]`)
	san_e2e.Expect(code).ToHaveCount(1)
	var wrap string
	p.Evaluate(`getComputedStyle(document.querySelector('[data-testid=import-row-2] [title="`+lotImp+`"]')).whiteSpace`, &wrap)
	if wrap != "nowrap" {
		t.Fatalf("batch number white-space %q, want nowrap", wrap)
	}
	stinShot(p, "import-stock-check-1280")
	p.TestID("import-run").Click()
	san_e2e.Expect(p.TestID("import-created")).ToHaveText("1")
	p.TestID("import-done").Click()
	p.TestID("quick-all").Click() // far-off expiry: not under "Perlu tindakan"
	san_e2e.Expect(p.CSS("[data-testid=batch-list]").Text(lotImp)).ToBeVisible()
	if got := stkLots(t, s, s.MainWarehouse, teh)[lotImp]; got != 12 {
		t.Fatalf("imported lot holds %d, want 12 (2 pak x 6)", got)
	}

	// Tambah batch: a lot typed in by hand.
	p.Role("button", "Tambah batch").First().Click()
	dlg := p.TestID("add-batch-dialog")
	san_e2e.Expect(dlg).ToBeVisible()
	dlg.TestID("add-batch-product").Fill(teh.GetSku())
	dlg.Role("button", "/^"+teh.GetName()+"/").Click()
	dlg.TestID("add-batch-qty").Fill("5")
	dlg.TestID("add-batch-number").Fill(lotAdd)
	dlg.TestID("add-batch-expiry").Fill("0330")
	stinShot(p, "add-batch-1280")
	dlg.Role("button", "Simpan batch").Click()
	san_e2e.Expect(p.Text("Batch " + teh.GetName() + " ditambahkan")).ToBeVisible()
	if got := stkLots(t, s, s.MainWarehouse, teh)[lotAdd]; got != 5 {
		t.Fatalf("added lot holds %d, want 5", got)
	}
}

// acceptance: ADJUST-3, ADJUST-4
func TestV2StockIn_Adjust(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	sabun := s.Product(t, "SB"+m, "Sabun "+m, "pcs", 5000)
	lot, empty := "SB-"+m, "SE-"+m
	stkLot(t, s, s.MainWarehouse, sabun, lot, "2099-12-31", 10, 3000)
	stkLot(t, s, s.MainWarehouse, sabun, empty, "2099-12-31", 0, 3000) // the system shows it empty
	tok := stkAdmin(t, s, "Admin "+m)

	// Batch page: the row's "..." > Koreksi stok; taking more than there is
	// is refused on the form.
	p := s.Page(t, tok, s.MainWarehouse)
	p.Goto("/inventory/batches")
	p.TestID("quick-all").Click()
	p.Role("button", "Aksi untuk batch "+lot).Click()
	p.Role("menuitem", "Koreksi stok").Click()
	dlg := p.TestID("adjust-dialog")
	san_e2e.Expect(dlg).ToBeVisible()
	dlg.TestID("adjust-remove").Click()
	dlg.TestID("adjust-qty").Fill("15")
	dlg.Role("button", "Simpan koreksi").Click()
	san_e2e.Expect(dlg.Text("/^Paling banyak 10 pcs/")).ToBeVisible()
	dlg.TestID("adjust-qty").Fill("3")
	chooseValue(dlg.TestID("adjust-reason"), "MISCOUNT")
	san_e2e.Expect(dlg.Text("Stok batch: 10 → 7 pcs")).ToBeVisible()
	stinShot(p, "adjust-1280")
	dlg.Role("button", "Simpan koreksi").Click()
	san_e2e.Expect(p.Text("Stok Sabun " + m + " dikoreksi")).ToBeVisible()
	if got := stkLots(t, s, s.MainWarehouse, sabun)[lot]; got != 7 {
		t.Fatalf("lot holds %d after -3, want 7", got)
	}
	adj := stkMovements(t, s, s.MainWarehouse, sabun, inventoryv1.MovementType_MOVEMENT_TYPE_ADJUSTMENT)
	if len(adj) != 1 || adj[0].GetQty() != -3 || !strings.HasPrefix(adj[0].GetReason(), "Salah hitung") {
		t.Fatalf("want one ADJUSTMENT -3 'Salah hitung', got %v", adj)
	}

	// Phone, product page: Koreksi stok on the product offers the empty lot
	// too (stock found for a lot the system shows as gone).
	ph := s.Page(t, tok, s.MainWarehouse, Phone())
	ph.Goto("/products/" + sabun.GetId() + "?tab=batches")
	ph.TestID("product-adjust").Click()
	pd := ph.TestID("adjust-dialog")
	san_e2e.Expect(pd).ToBeVisible()
	chooseValue(pd.TestID("adjust-lot"), stinLotID(t, s, sabun, empty))
	pd.TestID("adjust-qty").Fill("4")
	san_e2e.Expect(pd.Text("Stok batch: 0 → 4 pcs")).ToBeVisible()
	NoSideScroll(t, ph)
	stinShot(ph, "adjust-product-390")
	pd.Role("button", "Simpan koreksi").Click()
	san_e2e.Expect(ph.Text("Stok Sabun " + m + " dikoreksi")).ToBeVisible()
	if got := stkLots(t, s, s.MainWarehouse, sabun)[empty]; got != 4 {
		t.Fatalf("empty lot holds %d after +4, want 4", got)
	}
}

// stinLotID is the id of p's lot batchNo.
func stinLotID(t *testing.T, s *Shop, p *inventoryv1.Product, batchNo string) string {
	t.Helper()
	r := rpc(s.As.Batches.SearchBatches(context.Background(), connect.NewRequest(&inventoryv1.SearchBatchesRequest{
		ProductId: p.GetId(), Query: batchNo, Limit: 10,
	}))).Must(t, "SearchBatches")
	for _, b := range r.GetBatches() {
		if b.GetBatchNumber() == batchNo {
			return b.GetId()
		}
	}
	t.Fatalf("lot %s not found", batchNo)
	return ""
}

// acceptance: OPNAME-15, OPNAME-16, OPNAME-17
func TestV2StockIn_OpnameAddLots(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	shelf := s.Product(t, "RK"+m, "Kecap "+m, "botol", 9000)
	found := s.Product(t, "FD"+m, "Saus "+m, "botol", 8000)
	lotShelf, lotFound := "RK-"+m, "FD-"+m
	stkLot(t, s, s.MainWarehouse, shelf, lotShelf, "2099-12-31", 10, 6000)
	stkLot(t, s, s.MainWarehouse, found, lotFound, "2099-12-31", 0, 5000) // empty in the system
	tok := stkAdmin(t, s, "Admin "+m)

	p := s.Page(t, tok, s.MainWarehouse)
	p.Goto("/inventory/stocktake")
	p.Role("button", "Mulai opname").Click()
	start := p.Role("dialog", "")
	san_e2e.Expect(start).ToBeVisible()
	start.Label("/^Nama/").Fill("Opname kosong " + m)
	start.Text("Masukkan semua batch yang ada stok").Click() // off: an empty sheet
	start.Role("button", "Mulai opname").Click()
	p.ExpectURL(`/inventory/stocktake/[0-9a-f-]{36}$`)
	san_e2e.Expect(p.TestID("count-progress")).ToContainText("0 / 0 dihitung")

	// Tambah batch: the lot the system shows as empty can be counted.
	p.TestID("count-add-lots").Click()
	add := p.TestID("add-lots-dialog")
	san_e2e.Expect(add).ToBeVisible()
	add.TestID("add-lots-search").Fill(found.GetSku())
	lotRow := add.TestID("add-lot-" + lotFound)
	san_e2e.Expect(lotRow).ToContainText("Sistem 0")
	lotRow.Click()
	stinShot(p, "opname-add-lots-1280")
	add.Role("button", "Tambah 1 batch").Click()
	san_e2e.Expect(p.Text("1 batch ditambahkan ke opname")).ToBeVisible()
	in := p.Label("Jumlah dihitung " + found.GetName() + ", batch " + lotFound)
	in.Fill("3")
	in.Press("Enter")
	san_e2e.Expect(p.TestID("diff-" + lotFound)).ToHaveText("+3")

	// A scan with no line opens Tambah batch on that code.
	p.Label("Scan SKU atau batch").Fill(lotShelf)
	p.Label("Scan SKU atau batch").Press("Enter")
	san_e2e.Expect(add).ToBeVisible()
	san_e2e.Expect(add.TestID("add-lot-" + lotShelf)).ToContainText("Sistem 10")
	add.Role("button", "Batal").Click()
	san_e2e.Expect(add).ToBeHidden()

	// "..." > Tambah semua batch yang ada stok.
	p.Role("button", "Aksi lain").Click()
	p.Role("menuitem", "Tambah semua batch yang ada stok").Click()
	p.Role("alertdialog", "").Role("button", "Tambah semua batch yang ada stok").Click()
	san_e2e.Expect(p.TestID("count-progress")).ToContainText("1 / 2 dihitung")

	// The same on a phone: Tambah batch is in the bottom bar's "...".
	ph := s.Page(t, tok, s.MainWarehouse, Phone())
	ph.Goto(strings.TrimPrefix(p.URL(), s.URL))
	ph.Role("button", "/^Aksi lain/").First().Click()
	ph.Role("menuitem", "Tambah batch").Click()
	pa := ph.TestID("add-lots-dialog")
	san_e2e.Expect(pa).ToBeVisible()
	pa.TestID("add-lots-search").Fill(shelf.GetSku())
	san_e2e.Expect(pa.TestID("add-lot-" + lotShelf)).ToContainText("Sudah di opname")
	NoSideScroll(t, ph)
	stinShot(ph, "opname-add-lots-390")
}

// acceptance: IMPORT-10, ADDBATCH-3
func TestV2StockIn_Phone(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	aqua := s.Product(t, "AQP"+m, "Aqua "+m, "botol", 4000, Unit("dus", 24, 84000))
	tok := stkAdmin(t, s, "Admin "+m)

	p := s.Page(t, tok, s.MainWarehouse, Phone())
	p.Goto("/inventory/batches")
	// The bottom bar: Tambah batch, Impor stok in its "...".
	san_e2e.Expect(p.Role("button", "Tambah batch").First()).ToBeVisible()
	p.Role("button", "/^Aksi lain/").First().Click()
	p.Role("menuitem", "Impor stok").Click()
	stinUpload(p, "stok.csv", "sku,jumlah,satuan\n"+aqua.GetSku()+",2,dus\n")
	p.TestID("import-next").Click()
	san_e2e.Expect(p.TestID("import-card-2")).ToContainText("Baru")
	NoSideScroll(t, p)
	stinShot(p, "import-stock-check-390")
	p.TestID("import-run").Click()
	san_e2e.Expect(p.TestID("import-created")).ToHaveText("1")
	stinShot(p, "import-stock-done-390")
	p.TestID("import-done").Click()
	if got := stkOnHand(t, s, s.MainWarehouse, aqua); got != 48 {
		t.Fatalf("phone import: %d on hand, want 48", got)
	}

	// Tambah batch on a phone: the form fits, the pack converts to botol.
	p.Role("button", "Tambah batch").First().Click()
	dlg := p.TestID("add-batch-dialog")
	san_e2e.Expect(dlg).ToBeVisible()
	dlg.TestID("add-batch-product").Fill(aqua.GetSku())
	dlg.Role("button", "/^"+aqua.GetName()+"/").Click()
	dlg.TestID("add-batch-qty").Fill("1")
	dlg.TestID("add-batch-number").Fill("AB-" + m) // stkLots keys lots by number
	chooseNamed(dlg, "Satuan", "dus (24)")
	san_e2e.Expect(dlg.Text("= 24 botol")).ToBeVisible()
	dlg.Role("button", "Tidak kedaluwarsa").Click()
	san_e2e.Expect(dlg.Role("button", "Isi tanggal")).ToBeVisible()
	NoSideScroll(t, p)
	stinShot(p, "add-batch-390")
	dlg.Role("button", "Simpan batch").Click()
	san_e2e.Expect(p.Text("Batch " + aqua.GetName() + " ditambahkan")).ToBeVisible()
	if got := stkOnHand(t, s, s.MainWarehouse, aqua); got != 72 {
		t.Fatalf("after Tambah batch: %d on hand, want 72", got)
	}
}
