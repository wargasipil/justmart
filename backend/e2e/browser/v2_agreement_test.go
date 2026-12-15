package browser

import (
	"context"
	"regexp"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
)

// Kesepakatan harga screens of frontend_v2 (/inventory/price-agreements and
// its /new form).

// stkAgreements is the supplier's agreements (active and archived).
func stkAgreements(t *testing.T, s *Shop, supplierID string) []*inventoryv1.PriceAgreement {
	t.Helper()
	r := rpc(s.As.Agreements.ListPriceAgreements(context.Background(), connect.NewRequest(&inventoryv1.ListPriceAgreementsRequest{
		SupplierId: supplierID, Limit: 100, IncludeInactive: true,
	}))).Must(t, "ListPriceAgreements")
	return r.GetAgreements()
}

// acceptance: AGREE-24
func TestV2Stock_CreateAgreementWithTwoProducts(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	sup := s.Supplier(t, "SP"+m[len(m)-4:], "PT Sumber Rejeki "+m)
	a := s.Product(t, "AGA"+m, "Susu Kotak "+m, "pcs", 6000, Unit("karton", 24, 130000))
	b := s.Product(t, "AGB"+m, "Air Mineral "+m, "pcs", 4000, Unit("dus", 12, 42000))

	p := s.OwnerPage(t)
	p.Goto("/inventory/price-agreements")
	p.Role("button", "Kesepakatan baru").First().Click()
	p.ExpectURL(`/inventory/price-agreements/new$`)

	p.TestID("agr-supplier").Fill(sup.GetCode())
	p.Role("button", "/^"+regexp.QuoteMeta(sup.GetName())+"/").Click()
	san_e2e.Expect(p.TestID("agr-supplier-chosen")).ToContainText(sup.GetName())

	search := p.Label("Cari produk (nama / SKU) untuk ditambahkan")
	for i, prod := range []*inventoryv1.Product{a, b} {
		search.Fill(prod.GetSku())
		p.Role("button", "/^"+regexp.QuoteMeta(prod.GetName())+"/").Click()
		n := string(rune('1' + i))
		san_e2e.Expect(p.TestID("agr-line-" + n)).ToContainText(prod.GetName())
		p.Label("Baris " + n + ": Harga sepakat").Fill([]string{"125000", "40000"}[i])
	}
	p.Role("button", "Simpan").Last().Click()

	// Back on the list, both rows under the supplier's heading in Sedang berlaku.
	san_e2e.Expect(p.Text("2 kesepakatan disimpan")).ToBeVisible()
	p.ExpectURL(`/inventory/price-agreements$`)
	san_e2e.Expect(p.TestID("quick-current")).ToHaveAttr("aria-checked", "true")
	heading := "/^" + regexp.QuoteMeta(sup.GetName()) + " \\(" + regexp.QuoteMeta(sup.GetCode()) + "\\) · 2 (produk|obat)$/i"
	san_e2e.Expect(p.Text(heading).First()).ToBeVisible()
	san_e2e.Expect(p.Role("row", "").Filter(a.GetName())).ToBeVisible()
	san_e2e.Expect(p.Role("row", "").Filter(b.GetName())).ToBeVisible()

	got := stkAgreements(t, s, sup.GetId())
	prices := map[string]int64{}
	for _, x := range got {
		if x.GetActive() {
			prices[x.GetProductId()] = x.GetPrice()
		}
	}
	if len(got) != 2 || prices[a.GetId()] != 125000 || prices[b.GetId()] != 40000 {
		t.Fatalf("agreements after Simpan: %v", got)
	}
}

// acceptance: AGREE-25
func TestV2Stock_ArchiveAndRestoreAgreement(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	sup := s.Supplier(t, "SR"+m[len(m)-4:], "CV Maju Jaya "+m)
	prod := s.Product(t, "AGR"+m, "Kopi Bubuk "+m, "pcs", 9000, Unit("dus", 20, 170000))
	var unitID string
	for _, u := range prod.GetUnits() {
		if !u.GetIsBase() {
			unitID = u.GetId()
		}
	}
	rpc(s.As.Agreements.CreatePriceAgreement(context.Background(), connect.NewRequest(&inventoryv1.CreatePriceAgreementRequest{
		SupplierId: sup.GetId(), ProductId: prod.GetId(), ProductUnitId: unitID, Price: 160000,
	}))).Must(t, "CreatePriceAgreement")
	row := func(p *san_e2e.Page) san_e2e.Locator { return p.Role("row", "").Filter(prod.GetName()) }

	p := s.OwnerPage(t)
	p.Goto("/inventory/price-agreements")
	san_e2e.Expect(row(p)).ToBeVisible()

	// Arsipkan (confirm): it leaves Sedang berlaku.
	p.Role("button", "Tindakan untuk "+prod.GetName()).Click()
	p.Role("menuitem", "Arsipkan").Click()
	ask := p.Role("alertdialog", "")
	san_e2e.Expect(ask).ToContainText("Arsipkan kesepakatan?")
	ask.Role("button", "Arsipkan").Click()
	san_e2e.Expect(p.Text("Kesepakatan " + prod.GetName() + " diarsipkan")).ToBeVisible()
	san_e2e.Expect(row(p)).ToBeHidden()

	// Tampilkan diarsipkan, chip Diarsipkan: it is there.
	p.TestID("filter").Click()
	p.Text("Tampilkan diarsipkan").Click()
	p.Role("button", "Terapkan").Click()
	p.TestID("quick-archived").Click()
	san_e2e.Expect(row(p)).ToBeVisible()
	san_e2e.Expect(row(p)).ToContainText("Diarsipkan")

	// Pulihkan: back in Sedang berlaku.
	p.Role("button", "Tindakan untuk "+prod.GetName()).Click()
	p.Role("menuitem", "Pulihkan").Click()
	san_e2e.Expect(p.Text("Kesepakatan " + prod.GetName() + " dipulihkan")).ToBeVisible()
	san_e2e.Expect(row(p)).ToBeHidden()
	p.TestID("quick-current").Click()
	san_e2e.Expect(row(p)).ToBeVisible()

	got := stkAgreements(t, s, sup.GetId())
	if len(got) != 1 || !got[0].GetActive() {
		t.Fatalf("after Pulihkan want one active agreement, got %v", got)
	}
}
