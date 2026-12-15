package browser

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	prescriptionv1 "github.com/justmart/backend/gen/prescription_iface/v1"
)

// Resep screens of frontend_v2 (/prescriptions, pharmacy mode).

// acceptance: RX-7
func TestV2Sell_RxCreateFillAtCashierCancel(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	sellPharmacy(t, s)
	m := marker()
	amox := sellRxProduct(t, s, "AX"+m, "Amoxicillin "+m, "strip", 12000)
	s.Stock(t, amox, "LA"+m, 10, 8000)
	ibu := sellCustomer(t, s, "Ibu Rina "+m, "0817"+m[len(m)-6:])
	other := sellRx(t, s, ibu.GetId(), "dr. Lama", 1, amox) // the one to cancel
	apoteker := s.User(t, authv1.Role_ROLE_APOTEKER, "Apoteker Dewi")
	tok := s.Login(t, apoteker.Email, apoteker.Password)

	p := s.Page(t, tok, s.MainWarehouse)
	p.Goto("/prescriptions/new")

	// Pasien & dokter.
	p.Placeholder("Cari nama atau no. HP pelanggan").Fill(ibu.GetName())
	p.Role("button", "/^"+ibu.GetName()+"/").Click()
	san_e2e.Expect(p.TestID("rx-patient-chosen")).ToContainText(ibu.GetName())
	p.TestID("rx-doctor").Fill("dr. Hendra, Sp.A")
	// Obat: one line, 1 strip.
	medSearch := p.Placeholder("Cari obat untuk ditambahkan (nama atau SKU)")
	medSearch.Fill(amox.GetName())
	// The match sits under the sticky save bar at 720 px; Enter takes it.
	san_e2e.Expect(p.Role("button", "/^"+amox.GetName()+"/")).ToBeVisible()
	medSearch.Press("Enter")
	san_e2e.Expect(p.TestID("rx-line-1")).ToContainText(amox.GetName())
	p.TestID("rx-line-1-qty").Fill("1")
	p.Role("button", "Simpan & tebus di kasir").Click()

	// The cashier opens with it attached.
	p.ExpectURL(`/pos$`)
	list := rpc(s.As.Prescriptions.ListPrescriptions(context.Background(), connect.NewRequest(&prescriptionv1.ListPrescriptionsRequest{
		CustomerId: ibu.GetId(), Limit: 10,
	}))).Must(t, "ListPrescriptions")
	var rx *prescriptionv1.Prescription
	for _, r := range list.GetPrescriptions() {
		if r.GetId() != other.GetId() {
			rx = r
		}
	}
	if rx == nil || rx.GetIssuerName() != "dr. Hendra, Sp.A" || len(rx.GetItems()) != 1 || rx.GetItems()[0].GetPrescribedQty() != 1 {
		t.Fatalf("the new prescription was not saved as entered: %v", rx)
	}
	san_e2e.Expect(p.TestID("pos-rx-attached")).ToContainText(rx.GetRxNo() + " · dr. Hendra, Sp.A")

	// Fill it: the medicine goes in without waiting, paid exact, F8.
	search := p.TestID("pos-search")
	search.Fill(amox.GetName())
	p.TestID("result-" + amox.GetSku() + "-strip").Click()
	san_e2e.Expect(p.TestID("line-" + amox.GetSku())).ToBeVisible()
	san_e2e.Expect(p.TestID("pos-rx-dialog")).ToBeHidden()
	p.TestID("pay-cash").Click()
	p.TestID("quick-0").Click()
	p.Press("F8")
	san_e2e.Expect(p.TestID("pos-done")).ToBeVisible()
	p.TestID("pos-next").Click()
	san_e2e.Expect(p.TestID("pos-done")).ToBeHidden()

	// Every line given: the list moves it to Diberikan.
	p.Goto("/prescriptions?q=done")
	san_e2e.Expect(p.Role("radio", "/^Diberikan/")).ToBeChecked()
	row := p.Role("row", "").Filter(rx.GetRxNo())
	san_e2e.Expect(row).ToContainText("Diberikan")
	san_e2e.Expect(row).ToContainText("1/1 item")

	// Cancel the other one: it shows Dibatalkan.
	p.Goto("/prescriptions")
	p.Role("button", "Aksi untuk "+other.GetRxNo()).Click()
	p.Role("menuitem", "Batalkan resep").Click()
	confirm := p.Role("alertdialog", "")
	san_e2e.Expect(confirm).ToContainText("Batalkan " + other.GetRxNo() + "?")
	confirm.Role("button", "Batalkan resep").Click()
	san_e2e.Expect(p.Text("Resep " + other.GetRxNo() + " dibatalkan")).ToBeVisible()
	san_e2e.Expect(p.Role("row", "").Filter(other.GetRxNo())).ToBeHidden() // gone from Aktif
	p.Role("radio", "/^Dibatalkan/").Click()
	cancelled := p.Role("row", "").Filter(other.GetRxNo())
	san_e2e.Expect(cancelled).ToContainText("Dibatalkan")

	for id, want := range map[string]string{rx.GetId(): "DISPENSED", other.GetId(): "VOIDED"} {
		got := rpc(s.As.Prescriptions.GetPrescription(context.Background(),
			connect.NewRequest(&prescriptionv1.GetPrescriptionRequest{Id: id}))).Must(t, "GetPrescription").GetPrescription()
		if got.GetStatus() != want {
			t.Fatalf("prescription %s status %s, want %s", got.GetRxNo(), got.GetStatus(), want)
		}
	}
}
