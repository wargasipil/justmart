package browser

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/gen/inventory_iface/v1/inventoryifacev1connect"
	purchasingv1 "github.com/justmart/backend/gen/purchasing_iface/v1"
)

// A retail shop (toko) on frontend_v2 (P9): the till never sells an expired
// lot (San 2026-12-15: retail does what a pharmacy does), the screens read like
// a shop, not a pharmacy, and the no-expiry placeholder is never a date. The
// pharmacy pack keeps its own words. Helpers carry the prefix ret.

// retCategories is the CategoryService as the owner (the harness has no client
// for it).
func retCategories(s *Shop) inventoryifacev1connect.CategoryServiceClient {
	return inventoryifacev1connect.NewCategoryServiceClient(http.DefaultClient, s.URL+"/api", connect.WithInterceptors(bearer(s.Owner.Access)))
}

// retPlaceholders is every input / textarea placeholder inside selector,
// joined with " | ".
func retPlaceholders(p *san_e2e.Page, selector string) string {
	var out string
	p.Evaluate(`[...document.querySelectorAll(`+jsQuote(selector+` textarea, `+selector+` input`)+`)].map((e) => e.placeholder).filter(Boolean).join(" | ")`, &out)
	return out
}

func jsQuote(s string) string { return "'" + strings.ReplaceAll(s, "'", `\'`) + "'" }

// retBody is the page's visible text.
func retBody(p *san_e2e.Page) string {
	var out string
	p.Evaluate(`document.body.innerText`, &out)
	return out
}

// retNoPharmacyWords fails t when the page shows a pharmacy word.
func retNoPharmacyWords(t *testing.T, p *san_e2e.Page, where string) {
	t.Helper()
	body := strings.ToLower(retBody(p))
	for _, w := range []string{"resep", "apotek", "obat", "golongan", "pasien", "dokter"} {
		if strings.Contains(body, w) {
			i := strings.Index(body, w)
			lo, hi := max(0, i-40), min(len(body), i+40)
			t.Fatalf("%s shows the pharmacy word %q: …%s…", where, w, body[lo:hi])
		}
	}
}

// acceptance: POS-24
func TestV2Retail_TillNeverSellsExpiredLots(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2()) // retail is the default
	m := marker()
	roti := s.Product(t, "RT"+m, "Roti Tawar "+m, "pcs", 15000)
	oldRoti, newRoti := "RT-OLD"+m, "RT-NEW"+m
	stkLot(t, s, s.MainWarehouse, roti, oldRoti, stkDay(-3), 5, 9000)
	stkLot(t, s, s.MainWarehouse, roti, newRoti, stkDay(20), 3, 9000)
	susu := s.Product(t, "SU"+m, "Susu Kotak "+m, "pcs", 6000)
	oldSusu := "SU-OLD" + m
	stkLot(t, s, s.MainWarehouse, susu, oldSusu, stkDay(-1), 4, 4000)
	cashier := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir Rina")
	tok := s.Login(t, cashier.Email, cashier.Password)

	p := s.Page(t, tok, s.MainWarehouse)
	p.Goto("/pos")
	search := p.TestID("pos-search")

	// Roti: 3 to sell, the 5 expired ones held back and said so.
	search.Fill(roti.GetName())
	row := p.TestID("result-" + roti.GetSku() + "-pcs")
	san_e2e.Expect(row).ToContainText("stok 3")
	san_e2e.Expect(p.TestID("expired-" + roti.GetSku() + "-pcs")).ToHaveText("5 kedaluwarsa")

	// Susu: only expired stock left. Its row says so and cannot be picked; a
	// scan of its SKU is refused with the out-of-stock warning.
	search.Fill(susu.GetName())
	srow := p.TestID("result-" + susu.GetSku() + "-pcs")
	san_e2e.Expect(srow).ToContainText("stok 0")
	san_e2e.Expect(p.TestID("expired-" + susu.GetSku() + "-pcs")).ToHaveText("4 kedaluwarsa")
	san_e2e.Expect(srow).ToHaveAttr("aria-disabled", "true")
	stinShot(p, "pos24-expired-cue-desktop")
	search.Fill(susu.GetSku())
	search.Press("Enter")
	san_e2e.Expect(p.Text("Stok " + susu.GetName() + " habis di gudang ini")).ToBeVisible()
	san_e2e.Expect(p.TestID("line-" + susu.GetSku()).IncludeHidden()).ToHaveCount(0)

	// Sell 2 Roti: they come from the good lot, the expired one is untouched.
	search.Fill(roti.GetSku())
	san_e2e.Expect(p.TestID("result-" + roti.GetSku() + "-pcs")).ToBeVisible()
	search.Press("Enter")
	san_e2e.Expect(p.TestID("line-" + roti.GetSku())).ToBeVisible()
	p.TestID("step-" + roti.GetSku() + "-more").Click()
	p.TestID("pay-cash").Click()
	p.TestID("pos-paid").Fill("50000")
	p.Press("F8")
	san_e2e.Expect(p.TestID("pos-done")).ToBeVisible()
	lots := stkLots(t, s, s.MainWarehouse, roti)
	if lots[oldRoti] != 5 || lots[newRoti] != 1 {
		t.Fatalf("after selling 2 Roti: expired lot %d (want 5), good lot %d (want 1)", lots[oldRoti], lots[newRoti])
	}

	// Phone: the same cue on the result row, no sideways scroll.
	ph := s.Page(t, tok, s.MainWarehouse, Phone())
	ph.Goto("/pos")
	ph.TestID("pos-search").Fill(susu.GetName())
	san_e2e.Expect(ph.TestID("expired-" + susu.GetSku() + "-pcs")).ToHaveText("4 kedaluwarsa")
	NoSideScroll(t, ph)
	stinShot(ph, "pos24-expired-cue-phone")

	// The owner's dashboard counts the two expired lots under Perlu tindakan.
	own := s.OwnerPage(t)
	own.Goto("/")
	todo := own.TestID("todo-expired")
	san_e2e.Expect(todo).ToContainText("Batch kedaluwarsa")
	san_e2e.Expect(todo).ToContainText("2")

	// Musnahkan clears the Susu lot: the till stops counting it as expired.
	own.Goto("/inventory/batches")
	own.TestID("quick-expired").Click()
	own.Role("button", "Musnahkan batch "+oldSusu).Click()
	dlg := own.Role("dialog", "")
	san_e2e.Expect(dlg).ToContainText("Musnahkan batch " + oldSusu)
	dlg.Role("button", "Musnahkan").Click()
	san_e2e.Expect(own.Text("Batch " + oldSusu + " dimusnahkan")).ToBeVisible()
	own.Goto("/")
	san_e2e.Expect(own.TestID("todo-expired")).ToContainText("1")

	p.Reload()
	p.TestID("pos-search").Fill(susu.GetName())
	srow = p.TestID("result-" + susu.GetSku() + "-pcs")
	san_e2e.Expect(srow).ToContainText("stok 0")
	san_e2e.Expect(srow.Text("kedaluwarsa")).ToHaveCount(0)
}

// acceptance: RETAIL-3
func TestV2Retail_ReadsLikeAShop(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	ctx := context.Background()
	cats := retCategories(s)
	// A group marked "Perlu resep" while the shop was a pharmacy.
	group := rpc(cats.CreateCategory(ctx, connect.NewRequest(&inventoryv1.CreateCategoryRequest{
		Name: "Minuman " + m, Note: "Botol dan kaleng", PrescriptionOnly: true,
	}))).Must(t, "CreateCategory").GetCategory()
	prod := s.Product(t, "TS"+m, "Teh Botol "+m, "botol", 5000)
	s.Stock(t, prod, "TS-"+m, 20, 3000)
	sale := sellCashSale(t, s, 1, prod)
	cust := sellCustomer(t, s, "Bu Wati "+m, "0813"+m[len(m)-6:])

	p := s.OwnerPage(t)

	// Kategori: no "Perlu resep" anywhere, "kelompok" for a group.
	p.Goto("/products/categories")
	san_e2e.Expect(p.Text(group.GetName()).First()).ToBeVisible()
	retNoPharmacyWords(t, p, "Kategori list")
	p.Text(group.GetName()).First().Click()
	p.ExpectURL(`/products/categories/` + group.GetId() + `$`)
	san_e2e.Expect(p.Text("/Kelompok · 0 sub-kategori/").First()).ToBeVisible()
	retNoPharmacyWords(t, p, "Kategori detail")
	stinShot(p, "retail3-category-detail-desktop")
	p.Role("button", "Ubah").First().Click()
	dlg := p.Role("dialog", "Ubah kategori")
	san_e2e.Expect(dlg).ToBeVisible()
	san_e2e.Expect(dlg).ToContainText("Tanpa induk (kelompok)")
	san_e2e.Expect(dlg.Text("resep")).ToHaveCount(0)
	dlg.Role("button", "Simpan").Click()
	san_e2e.Expect(dlg).ToBeHidden()
	// Saving in retail keeps the mark it had (it is just not shown).
	got := rpc(cats.GetCategory(ctx, connect.NewRequest(&inventoryv1.GetCategoryRequest{Id: group.GetId()}))).Must(t, "GetCategory").GetCategory()
	if !got.GetPrescriptionOnly() {
		t.Fatalf("saving the category in retail cleared its prescription mark")
	}
	p.Goto("/products/categories")
	p.Role("button", "Tambah kategori").First().Click()
	add := p.Role("dialog", "Tambah kategori")
	san_e2e.Expect(add).ToContainText("Kelompok berisi sub-kategori")
	san_e2e.Expect(add.Text("resep")).ToHaveCount(0)
	p.Press("Escape")

	// Pengaturan › Pencetakan: the receipt examples are a shop's.
	p.Goto("/settings?section=printing")
	san_e2e.Expect(p.Text("Pencetakan").First()).ToBeVisible()
	ph := retPlaceholders(p, "main")
	if !strings.Contains(ph, "TOKO ANDA") || !strings.Contains(ph, "Terima kasih!") || strings.Contains(strings.ToLower(ph), "apotek") {
		t.Fatalf("receipt placeholders %q: want TOKO ANDA / Terima kasih!", ph)
	}

	// Refund: the reason example is not about medicine.
	p.Goto("/orders/" + sale.GetId())
	p.Role("button", "Aksi lain").Click()
	p.Role("menuitem", "Refund").Click()
	rd := p.Role("dialog", "Refund "+sale.GetSaleNo())
	san_e2e.Expect(rd).ToBeVisible()
	if ph := retPlaceholders(p, "[role=dialog]"); !strings.Contains(ph, "Salah barang") {
		t.Fatalf("refund reason placeholder %q: want Salah barang…", ph)
	}
	p.Press("Escape")

	// Pelanggan › Arsipkan: no prescriptions in the warning.
	p.Goto("/customers/" + cust.GetId())
	p.Role("button", "Aksi lain").Click()
	p.Role("menuitem", "Arsipkan").Click()
	ask := p.Role("alertdialog", "")
	san_e2e.Expect(ask).ToContainText("penjualan lamanya tetap ada")
	san_e2e.Expect(ask.Text("resep")).ToHaveCount(0)
	p.Press("Escape")

	// Aset tetap: the name example.
	p.Goto("/reports/fixed-assets")
	p.Role("button", "Tambah aset").First().Click()
	san_e2e.Expect(p.Role("dialog", "Tambah aset tetap")).ToBeVisible()
	if ph := retPlaceholders(p, "[role=dialog]"); !strings.Contains(ph, "Lemari pendingin") {
		t.Fatalf("fixed asset name placeholder %q: want Lemari pendingin", ph)
	}
	p.Press("Escape")

	// CaLK › Umum: the example is a shop's.
	p.Goto("/reports/notes")
	p.Role("button", "Ubah catatan umum").First().Click()
	san_e2e.Expect(p.Role("dialog", "").First()).ToBeVisible()
	if ph := retPlaceholders(p, "[role=dialog]"); !strings.Contains(ph, "Toko Maju") || strings.Contains(ph, "obat") {
		t.Fatalf("CaLK general note placeholder %q: want the Toko Maju example", ph)
	}
	p.Press("Escape")

	// Phone: the category page, no sideways scroll, no pharmacy word.
	pp := s.OwnerPage(t, Phone())
	pp.Goto("/products/categories/" + group.GetId())
	san_e2e.Expect(pp.Text("/Kelompok · 0 sub-kategori/").First()).ToBeVisible()
	retNoPharmacyWords(t, pp, "Kategori detail (phone)")
	NoSideScroll(t, pp)
	stinShot(pp, "retail3-category-detail-phone")
}

// acceptance: RETAIL-4
func TestV2Retail_PharmacyKeepsItsOwnWords(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), Business("pharmacy"))
	p := s.OwnerPage(t)

	p.Goto("/settings?section=printing")
	san_e2e.Expect(p.Text("Pencetakan").First()).ToBeVisible()
	if ph := retPlaceholders(p, "main"); !strings.Contains(ph, "APOTEK SEHAT") || !strings.Contains(ph, "semoga lekas sembuh") {
		t.Fatalf("pharmacy receipt placeholders %q: want APOTEK SEHAT / semoga lekas sembuh", ph)
	}

	p.Goto("/products/categories")
	p.Role("button", "Tambah kategori").First().Click()
	add := p.Role("dialog", "Tambah kategori")
	san_e2e.Expect(add).ToContainText("Golongan berisi sub-kategori")
	san_e2e.Expect(add).ToContainText("Perlu resep")
	stinShot(p, "retail4-pharmacy-category-dialog-desktop")
}

// acceptance: STOCK-24
func TestV2Stock_NoExpiryNeverShownAsADate(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	ctx := context.Background()
	sup := s.Supplier(t, "NX"+m, "Pemasok NX "+m)
	a := s.Product(t, "NA-"+m, "Sapu Ijuk "+m, "pcs", 30000, Unit("box", 30, 800000))
	b := s.Product(t, "NB-"+m, "Pel Lantai "+m, "pcs", 40000)
	o := docSentPO(t, s, sup, a, b)
	po := rpc(s.As.POs.GetPurchaseOrder(ctx, connect.NewRequest(&purchasingv1.GetPurchaseOrderRequest{Id: o.GetId()}))).Must(t, "GetPurchaseOrder").GetOrder()
	var lines []*purchasingv1.ReceiveLineInput
	for _, it := range po.GetItems() {
		lines = append(lines, &purchasingv1.ReceiveLineInput{
			PurchaseOrderItemId: it.GetId(), Qty: 1, BatchNumber: "NX-" + it.GetProductSku(),
			ExpirySource: inventoryv1.ExpirySource_EXPIRY_SOURCE_NONE,
		})
	}
	rpc(s.As.Receipts.CreateReceipt(ctx, connect.NewRequest(&purchasingv1.CreateReceiptRequest{PurchaseOrderId: o.GetId(), Lines: lines}))).Must(t, "CreateReceipt")

	p := s.OwnerPage(t)

	// Retur barang (the supplier return form, card RT2): each lot line says
	// it does not expire.
	p.Goto("/purchasing/" + o.GetId())
	p.Role("button", "Aksi lain").Click()
	p.Role("menuitem", "Retur barang").Click()
	ret := p.TestID("return-form")
	san_e2e.Expect(ret).ToContainText("NX-" + a.GetSku() + " · tidak kedaluwarsa")
	san_e2e.Expect(ret.Text("2099")).ToHaveCount(0)
	stinShot(p, "stock24-return-form-desktop")

	// Opname: the counting sheet's line says so too.
	p.Goto("/inventory/stocktake")
	p.Role("button", "Mulai opname").Click()
	start := p.Role("dialog", "")
	san_e2e.Expect(start).ToBeVisible()
	start.Label("/^Nama/").Fill("Opname NX " + m)
	start.Role("button", "Mulai opname").Click()
	p.ExpectURL(`/inventory/stocktake/[0-9a-f-]{36}$`)
	sheet := p.URL()
	stkCount(p, b.GetName(), "NX-"+b.GetSku(), 5)
	san_e2e.Expect(p.Text("/Tidak kedaluwarsa/").First()).ToBeVisible()
	if body := retBody(p); strings.Contains(body, "2099") {
		t.Fatalf("the counting sheet shows the no-expiry placeholder as a date")
	}
	stinShot(p, "stock24-count-sheet-desktop")
	ph := s.OwnerPage(t, Phone())
	ph.Goto(sheet[strings.Index(sheet, "/inventory/"):])
	ph.Label("Scan SKU atau batch").Fill("NX-" + a.GetSku())
	ph.Label("Scan SKU atau batch").Press("Enter")
	san_e2e.Expect(ph.Text("/NX-" + a.GetSku() + "/").First()).ToBeVisible()
	if body := retBody(ph); strings.Contains(body, "2099") {
		t.Fatalf("the phone counting card shows the no-expiry placeholder as a date")
	}
	NoSideScroll(t, ph)
	stinShot(ph, "stock24-count-sheet-phone")
}
