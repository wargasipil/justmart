package browser

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/jpeg"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	customerv1 "github.com/justmart/backend/gen/customer_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	posv1 "github.com/justmart/backend/gen/pos_iface/v1"
	prescriptionv1 "github.com/justmart/backend/gen/prescription_iface/v1"
)

// The pharmacy and cashier edges of frontend_v2 (P5): a new patient made
// inside Resep baru, Ubah on a partly given prescription, the cashier's
// optional "Lampirkan resep", the out-of-stock hint, pictures, grosir and
// Promo on cart lines, and the till with "Wajib scan resep" off.

// edgePicture uploads a small square JPEG as p's picture (both renditions).
func edgePicture(t *testing.T, s *Shop, p *inventoryv1.Product) {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 64, 64))
	for x := 0; x < 64; x++ {
		for y := 0; y < 64; y++ {
			img.Set(x, y, color.RGBA{R: uint8(200 - x), G: uint8(80 + y), B: 60, A: 255})
		}
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 85}); err != nil {
		t.Fatalf("encode jpeg: %v", err)
	}
	rpc(s.As.Products.UploadProductImage(context.Background(), connect.NewRequest(&inventoryv1.UploadProductImageRequest{
		ProductId: p.GetId(), ImageData: buf.Bytes(), ThumbData: buf.Bytes(), ContentType: "image/jpeg",
	}))).Must(t, "UploadProductImage")
}

// edgeFill sells qty base units of p with rx attached (a prescription partly
// given at the till).
func edgeFill(t *testing.T, s *Shop, rx *prescriptionv1.Prescription, p *inventoryv1.Product, qty int32) {
	t.Helper()
	ctx := context.Background()
	sale := rpc(s.As.Sales.StartSale(ctx, connect.NewRequest(&posv1.StartSaleRequest{}))).Must(t, "StartSale").GetSale()
	rpc(s.As.Sales.AttachPrescription(ctx, connect.NewRequest(&posv1.AttachPrescriptionRequest{SaleId: sale.GetId(), PrescriptionId: rx.GetId()}))).Must(t, "AttachPrescription")
	sale = rpc(s.As.Sales.AddItem(ctx, connect.NewRequest(&posv1.AddItemRequest{SaleId: sale.GetId(), ProductId: p.GetId(), Qty: qty}))).Must(t, "AddItem").GetSale()
	rpc(s.As.Sales.CompleteSale(ctx, connect.NewRequest(&posv1.CompleteSaleRequest{
		SaleId: sale.GetId(), PaymentSource: posv1.PaymentSource_PAYMENT_SOURCE_CASH, PaidAmount: sale.GetTotal(),
	}))).Must(t, "CompleteSale (rx)")
}

// acceptance: RX-9
func TestV2Rx_NewPatientInlineKeepsTheCashierRoundTrip(t *testing.T) {
	t.Parallel()
	s := sellPharmacy(t)
	m := marker()
	vit := s.Product(t, "VC"+m, "Vitamin C "+m, "strip", 5000)
	s.Stock(t, vit, "LV"+m, 20, 3000)
	amox := sellRxProduct(t, s, "AX"+m, "Amoxicillin "+m, "strip", 12000)
	s.Stock(t, amox, "LA"+m, 10, 8000)
	apoteker := s.User(t, authv1.Role_ROLE_APOTEKER, "Apoteker Dewi")
	tok := s.Login(t, apoteker.Email, apoteker.Password)

	p := s.Page(t, tok, s.MainWarehouse)
	p.Goto("/pos")
	search := p.TestID("pos-search")
	search.Fill(vit.GetSku())
	san_e2e.Expect(p.TestID("result-" + vit.GetSku() + "-strip")).ToBeVisible()
	search.Press("Enter")
	san_e2e.Expect(p.TestID("line-" + vit.GetSku())).ToBeVisible()

	// The prescription medicine waits; the patient has no prescription yet.
	search.Fill(amox.GetName())
	p.TestID("result-" + amox.GetSku() + "-strip").Click()
	san_e2e.Expect(p.TestID("pos-rx-dialog")).ToBeVisible()
	p.TestID("pos-rx-new").Click()
	p.ExpectURL(`/prescriptions/new\?returnTo=pos`)

	// Resep baru: a patient who is not a customer yet is added right here.
	patient := "Pak Joko " + m
	p.Placeholder("Cari nama atau no. HP pelanggan").Fill(patient)
	add := p.TestID("rx-patient-new-from")
	san_e2e.Expect(add).ToContainText("Tambah “" + patient + "” sebagai pasien baru")
	add.Click()
	dlg := p.Role("dialog", "Pasien baru")
	san_e2e.Expect(dlg).ToBeVisible()
	san_e2e.Expect(dlg.CSS(`input[name="name"]`)).ToHaveValue(patient)
	dlg.CSS(`input[name="phone"]`).Fill("0812" + m[len(m)-6:])
	stinShot(p, "rx9-new-patient-dialog-desktop")
	dlg.Role("button", "Simpan").Click()
	san_e2e.Expect(dlg).ToBeHidden()
	san_e2e.Expect(p.TestID("rx-patient-chosen")).ToContainText(patient)
	// Still on the form (the dialog's save did not submit the prescription).
	p.ExpectURL(`/prescriptions/new\?returnTo=pos`)

	p.TestID("rx-doctor").Fill("dr. Hendra")
	med := p.Placeholder("Cari obat untuk ditambahkan (nama atau SKU)")
	med.Fill(amox.GetName())
	san_e2e.Expect(p.Role("button", "/^"+amox.GetName()+"/")).ToBeVisible()
	med.Press("Enter")
	san_e2e.Expect(p.TestID("rx-line-1")).ToContainText(amox.GetName())
	p.TestID("rx-line-1-qty").Fill("2")
	p.Role("button", "Simpan & tebus di kasir").Click()

	// Back at the cashier: the kept cart, the waiting medicine, the new
	// prescription attached and its patient as the customer.
	p.ExpectURL(`/pos$`)
	san_e2e.Expect(p.TestID("pos-rx-attached")).ToContainText("dr. Hendra")
	san_e2e.Expect(p.TestID("line-" + vit.GetSku())).ToBeVisible()
	san_e2e.Expect(p.TestID("line-" + amox.GetSku())).ToBeVisible()
	san_e2e.Expect(p.TestID("pos-customer")).ToContainText(patient)

	found := rpc(s.As.Customers.SearchCustomers(context.Background(), connect.NewRequest(&customerv1.SearchCustomersRequest{
		Query: patient, Limit: 5,
	}))).Must(t, "SearchCustomers")
	if len(found.GetCustomers()) != 1 || found.GetCustomers()[0].GetPhone() != "0812"+m[len(m)-6:] {
		t.Fatalf("the new patient was not saved as a customer with the phone: %v", found.GetCustomers())
	}

	// The same form on a phone (Pasien baru under the search).
	ph := s.Page(t, tok, s.MainWarehouse, Phone())
	ph.Goto("/prescriptions/new")
	san_e2e.Expect(ph.TestID("rx-patient-new")).ToBeVisible()
	NoSideScroll(t, ph)
	stinShot(ph, "rx9-new-patient-form-phone")
	ph.TestID("rx-patient-new").Click()
	san_e2e.Expect(ph.Role("dialog", "Pasien baru")).ToBeVisible()
	stinShot(ph, "rx9-new-patient-dialog-phone")
}

// acceptance: RX-10
func TestV2Rx_PartlyGivenCannotBeEdited(t *testing.T) {
	t.Parallel()
	s := sellPharmacy(t)
	m := marker()
	amox := sellRxProduct(t, s, "AX"+m, "Amoxicillin "+m, "strip", 12000)
	s.Stock(t, amox, "LA"+m, 10, 8000)
	ibu := sellCustomer(t, s, "Ibu Rina "+m, "0817"+m[len(m)-6:])
	part := sellRx(t, s, ibu.GetId(), "dr. Sari", 3, amox)
	edgeFill(t, s, part, amox, 1)
	fresh := sellRx(t, s, ibu.GetId(), "dr. Baru", 2, amox)
	apoteker := s.User(t, authv1.Role_ROLE_APOTEKER, "Apoteker Dewi")
	tok := s.Login(t, apoteker.Email, apoteker.Password)
	p := s.Page(t, tok, s.MainWarehouse)

	// An untouched prescription still offers Ubah.
	p.Goto("/prescriptions/" + fresh.GetId())
	san_e2e.Expect(p.Role("button", "Ubah").First()).ToBeVisible()
	san_e2e.Expect(p.TestID("rx-edit-locked")).ToBeHidden()

	// Partly given: no Ubah, and the page says why.
	p.Goto("/prescriptions/" + part.GetId())
	locked := p.TestID("rx-edit-locked")
	san_e2e.Expect(locked).ToContainText("sudah diberikan")
	san_e2e.Expect(locked).ToContainText("batalkan resep ini lalu buat resep baru")
	san_e2e.Expect(p.Role("button", "Ubah")).ToHaveCount(0)
	san_e2e.Expect(p.Role("button", "Tebus di kasir").First()).ToBeVisible()
	stinShot(p, "rx10-partly-given-detail-desktop")

	// The list's row menu shows Ubah greyed out with the reason.
	p.Goto("/prescriptions")
	p.Role("button", "Aksi untuk "+part.GetRxNo()).Click()
	item := p.TestID("row-edit-locked-" + part.GetRxNo())
	san_e2e.Expect(item).ToContainText("Sebagian sudah diberikan")
	san_e2e.Expect(item).ToHaveAttr("aria-disabled", "true")
	stinShot(p, "rx10-partly-given-menu-desktop")
	p.Press("Escape")

	// Opening the edit address directly shows the reason, not a form.
	p.Goto("/prescriptions/" + part.GetId() + "/edit")
	san_e2e.Expect(p.TestID("rx-edit-locked")).ToContainText("sudah diberikan")
	san_e2e.Expect(p.TestID("rx-form")).ToHaveCount(0)

	ph := s.Page(t, tok, s.MainWarehouse, Phone())
	ph.Goto("/prescriptions/" + part.GetId())
	san_e2e.Expect(ph.TestID("rx-edit-locked")).ToBeVisible()
	NoSideScroll(t, ph)
	stinShot(ph, "rx10-partly-given-detail-phone")
}

// acceptance: POS-21
func TestV2Sell_PosHintsPicturesGrosirPromo(t *testing.T) {
	t.Parallel()
	s := sellPharmacy(t)
	m := marker()
	vit := s.Product(t, "VC"+m, "Vitamin C "+m, "strip", 5000)
	s.Stock(t, vit, "LV"+m, 20, 3000)
	edgePicture(t, s, vit)
	gone := s.Product(t, "HB"+m, "Habis Sirup "+m, "botol", 9000) // no stock
	air := s.Product(t, "AM"+m, "Air Mineral "+m, "botol", 4000)
	s.Stock(t, air, "LM"+m, 50, 2500)
	s.GrosirTier(t, air, 3, 3700)
	sabun := s.Product(t, "SB"+m, "Sabun "+m, "pcs", 10000)
	s.Stock(t, sabun, "LS"+m, 20, 6000)
	s.PercentDiscount(t, sabun, 1000)
	cashier := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir Ani")
	tok := s.Login(t, cashier.Email, cashier.Password)

	p := s.Page(t, tok, s.MainWarehouse)
	p.Goto("/pos")

	// Nothing needs a prescription: "Lampirkan resep" is still offered.
	opt := p.TestID("pos-rx-optional")
	san_e2e.Expect(opt).ToContainText("Tanpa resep")
	p.TestID("pos-attach-rx-optional").Click()
	san_e2e.Expect(p.TestID("pos-rx-dialog")).ToBeVisible()
	p.Press("Escape")
	san_e2e.Expect(p.TestID("pos-rx-dialog")).ToBeHidden()

	// A product hidden for being out of stock says so, with the switch (out of
	// stock is shown by default: hide it first).
	search := p.TestID("pos-search")
	p.CSS(`[data-scope="switch"][data-part="control"]`).First().Click()
	search.Fill(gone.GetName())
	hint := p.TestID("pos-hidden-oos")
	san_e2e.Expect(hint).ToContainText("1 obat cocok tapi disembunyikan karena stoknya habis di gudang ini")
	stinShot(p, "pos21-hidden-out-of-stock-desktop")
	p.TestID("pos-show-oos").Click()
	san_e2e.Expect(p.TestID("result-" + gone.GetSku() + "-botol")).ToBeVisible()

	// The product's picture leads its row.
	search.Fill(vit.GetName())
	san_e2e.Expect(p.TestID("result-" + vit.GetSku() + "-strip").CSS("img")).ToBeVisible()

	// Grosir: from 3 bottles the normal price is struck through.
	search.Fill(air.GetName())
	san_e2e.Expect(p.TestID("bulk-" + air.GetSku() + "-botol")).ToContainText("≥ 3 botol")
	search.Press("Enter")
	san_e2e.Expect(p.TestID("line-" + air.GetSku())).ToBeVisible()
	san_e2e.Expect(p.TestID("line-struck-" + air.GetSku())).ToHaveCount(0)
	p.TestID("step-" + air.GetSku() + "-more").Click()
	p.TestID("step-" + air.GetSku() + "-more").Click()
	san_e2e.Expect(p.TestID("line-struck-" + air.GetSku())).ToContainText("/" + rp(4000) + "/")
	san_e2e.Expect(p.TestID("line-" + air.GetSku())).ToContainText("harga grosir")

	// The automatic discount: Promo.
	search.Fill(sabun.GetSku())
	san_e2e.Expect(p.TestID("result-" + sabun.GetSku() + "-pcs")).ToBeVisible()
	search.Press("Enter")
	san_e2e.Expect(p.TestID("line-promo-" + sabun.GetSku())).ToContainText("Promo")
	san_e2e.Expect(p.TestID("line-promo-" + air.GetSku())).ToHaveCount(0)
	search.Fill(vit.GetName())
	p.Evaluate(`(() => { document.querySelector('[data-testid^="line-promo-"]').scrollIntoView({block: "center"}); return true })()`, nil)
	stinShot(p, "pos21-cart-grosir-promo-picture-desktop")

	// Phone: the same grosir hint on the result row, pictures, no side scroll.
	ph := s.Page(t, tok, s.MainWarehouse, Phone())
	ph.Goto("/pos")
	ps := ph.TestID("pos-search")
	ps.Fill(m)
	san_e2e.Expect(ph.TestID("bulk-" + air.GetSku() + "-botol")).ToContainText("≥ 3 botol")
	NoSideScroll(t, ph)
	stinShot(ph, "pos21-results-phone")
	ph.TestID("pos-cart-bar").Click()
	san_e2e.Expect(ph.TestID("pos-cart-sheet")).ToBeVisible()
	stinShot(ph, "pos21-cart-sheet-phone")
}

// acceptance: SET-14
func TestV2Sell_RxGateOffSellsWithoutPrescription(t *testing.T) {
	t.Parallel()
	s := sellPharmacy(t)
	m := marker()
	amox := sellRxProduct(t, s, "AX"+m, "Amoxicillin "+m, "strip", 12000)
	s.Stock(t, amox, "LA"+m, 10, 8000)
	ibu := sellCustomer(t, s, "Ibu Rina "+m, "0817"+m[len(m)-6:])
	rx := sellRx(t, s, ibu.GetId(), "dr. Sari", 1, amox)

	// The owner reads what Off means and switches it off.
	op := s.OwnerPage(t)
	op.Goto("/settings")
	san_e2e.Expect(op.Text("/Mati: obat keras dijual seperti produk biasa tanpa resep/").First()).ToBeVisible()
	stinShot(op, "set14-rx-gate-help-desktop")
	oph := s.OwnerPage(t, Phone())
	oph.Goto("/settings?section=general")
	san_e2e.Expect(oph.Text("/Mati: obat keras dijual seperti produk biasa tanpa resep/").First()).ToBeVisible()
	NoSideScroll(t, oph)
	stinShot(oph, "set14-rx-gate-help-phone")
	op.CSS(`[data-scope="switch"][data-part="control"]`).First().Click()
	op.TestID("settings-save").Click()
	san_e2e.Expect(op.Text("Pengaturan disimpan").First()).ToBeVisible()

	cashier := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir Ani")
	tok := s.Login(t, cashier.Email, cashier.Password)
	p := s.Page(t, tok, s.MainWarehouse)
	p.Goto("/pos")

	// The prescription medicine goes straight in; nothing asks for a resep.
	search := p.TestID("pos-search")
	search.Fill(amox.GetName())
	p.TestID("result-" + amox.GetSku() + "-strip").Click()
	san_e2e.Expect(p.TestID("line-" + amox.GetSku())).ToBeVisible()
	san_e2e.Expect(p.TestID("pos-rx-dialog")).ToBeHidden()
	san_e2e.Expect(p.TestID("pos-rx-needed")).ToHaveCount(0)
	// ...while Lampirkan resep stays available.
	san_e2e.Expect(p.TestID("pos-attach-rx-optional")).ToBeVisible()
	stinShot(p, "set14-gate-off-cart-desktop")
	php := s.Page(t, tok, s.MainWarehouse, Phone())
	php.Goto("/pos")
	php.TestID("pos-search").Fill(amox.GetName())
	san_e2e.Expect(php.TestID("add-" + amox.GetSku() + "-strip")).ToBeVisible()
	NoSideScroll(t, php)
	stinShot(php, "set14-gate-off-results-phone")
	p.TestID("pay-cash").Click()
	p.TestID("quick-0").Click()
	p.Press("F8")
	san_e2e.Expect(p.TestID("pos-done")).ToBeVisible()
	p.TestID("pos-next").Click()
	san_e2e.Expect(p.TestID("pos-done")).ToBeHidden()

	sales := rpc(s.As.Sales.ListSales(context.Background(), connect.NewRequest(&posv1.ListSalesRequest{
		Status: posv1.SaleStatus_SALE_STATUS_COMPLETED, Limit: 10,
	}))).Must(t, "ListSales")
	if len(sales.GetSales()) != 1 || sales.GetSales()[0].GetPrescriptionId() != "" {
		t.Fatalf("want 1 completed sale with no prescription, got %v", sales.GetSales())
	}

	// A cashier can still attach one.
	p.TestID("pos-attach-rx-optional").Click()
	dlg := p.TestID("pos-rx-dialog")
	san_e2e.Expect(dlg).ToBeVisible()
	dlg.TestID("pick-rx-" + rx.GetRxNo()).Click()
	san_e2e.Expect(p.TestID("pos-rx-attached")).ToContainText(rx.GetRxNo())
}
