package prescription_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	prescriptionifacev1 "github.com/justmart/backend/gen/prescription_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// seedStatuses creates one prescription per computed status for named
// patients and returns their ids by status.
func seedStatuses(t *testing.T, env rxEnv) map[string]string {
	t.Helper()
	mk := func(patient, doctor, issued, expires string) *prescriptionifacev1.Prescription {
		custID := seedCustomer(t, env.db, patient)
		prodID := seedProduct(t, env.db, "SKU-"+uniq(), "Drug "+uniq(), true)
		resp, err := env.svc.CreatePrescription(env.ctx, connect.NewRequest(&prescriptionifacev1.CreatePrescriptionRequest{
			CustomerId: custID,
			IssuerName: doctor,
			IssuedAt:   issued,
			ExpiresAt:  expires,
			Items:      []*prescriptionifacev1.PrescriptionItemInput{{ProductId: prodID, PrescribedQty: 2}},
		}))
		require.NoError(t, err)
		return resp.Msg.Prescription
	}
	active := mk("Siti Rahmawati", "dr. Andi Wijaya", daysAgo(1), dateIn(60))
	lastDay := mk("Budi Santoso", "dr. Rina Kurnia", daysAgo(10), daysAgo(0))
	expired := mk("Ani Wulandari", "Klinik Mitra Sehat", daysAgo(100), daysAgo(3))
	given := mk("Dewi Lestari", "dr. Andi Wijaya", daysAgo(5), dateIn(30))
	require.NoError(t, env.db.Model(&model.PrescriptionItem{}).Where("prescription_id = ?", given.Id).Update("dispensed_qty", 2).Error)
	voided := mk("Rudi Hartono", "dr. Rina Kurnia", daysAgo(2), dateIn(80))
	_, err := env.svc.VoidPrescription(env.ctx, connect.NewRequest(&prescriptionifacev1.VoidPrescriptionRequest{Id: voided.Id}))
	require.NoError(t, err)
	return map[string]string{"ACTIVE": active.Id, "LASTDAY": lastDay.Id, "EXPIRED": expired.Id, "DISPENSED": given.Id, "VOIDED": voided.Id}
}

func listRx(t *testing.T, env rxEnv, req *prescriptionifacev1.ListPrescriptionsRequest) *prescriptionifacev1.ListPrescriptionsResponse {
	t.Helper()
	resp, err := env.svc.ListPrescriptions(env.ctx, connect.NewRequest(req))
	require.NoError(t, err)
	return resp.Msg
}

// acceptance: RX-1
func TestListPrescriptions_StatusFilterCountsAndPages(t *testing.T) {
	t.Parallel()
	env := newRxEnv(t)
	ids := seedStatuses(t, env)

	want := map[string][]string{
		"ACTIVE":    {ids["ACTIVE"], ids["LASTDAY"]},
		"EXPIRED":   {ids["EXPIRED"]},
		"DISPENSED": {ids["DISPENSED"]},
		"VOIDED":    {ids["VOIDED"]},
	}
	for status, idsWant := range want {
		got := listRx(t, env, &prescriptionifacev1.ListPrescriptionsRequest{Status: status})
		require.Equal(t, int32(len(idsWant)), got.Total, status)
		gotIDs := []string{}
		for _, rx := range got.Prescriptions {
			require.Equal(t, status, rx.Status, "SQL filter and computed status agree")
			gotIDs = append(gotIDs, rx.Id)
		}
		require.ElementsMatch(t, idsWant, gotIDs, status)
	}

	// Paging inside one status: total is the status's count, the page holds one.
	page := listRx(t, env, &prescriptionifacev1.ListPrescriptionsRequest{Status: "ACTIVE", Limit: 1, Offset: 1})
	require.Equal(t, int32(2), page.Total)
	require.Len(t, page.Prescriptions, 1)

	all := listRx(t, env, &prescriptionifacev1.ListPrescriptionsRequest{})
	require.Equal(t, int32(5), all.Total)
}

// acceptance: RX-2
func TestListPrescriptions_SearchAndPatientName(t *testing.T) {
	t.Parallel()
	env := newRxEnv(t)
	ids := seedStatuses(t, env)

	byPatient := listRx(t, env, &prescriptionifacev1.ListPrescriptionsRequest{Query: "siti"})
	require.Equal(t, int32(1), byPatient.Total)
	require.Equal(t, ids["ACTIVE"], byPatient.Prescriptions[0].Id)
	require.Equal(t, "Siti Rahmawati", byPatient.Prescriptions[0].CustomerName)

	byDoctor := listRx(t, env, &prescriptionifacev1.ListPrescriptionsRequest{Query: "Andi", Status: "ACTIVE"})
	require.Equal(t, int32(1), byDoctor.Total)
	require.Equal(t, ids["ACTIVE"], byDoctor.Prescriptions[0].Id)

	no := byPatient.Prescriptions[0].RxNo
	byNo := listRx(t, env, &prescriptionifacev1.ListPrescriptionsRequest{Query: no})
	require.Equal(t, int32(1), byNo.Total)

	none := listRx(t, env, &prescriptionifacev1.ListPrescriptionsRequest{Query: "nobody-here"})
	require.Equal(t, int32(0), none.Total)
	require.Empty(t, none.Prescriptions)

	one, err := env.svc.GetPrescription(env.ctx, connect.NewRequest(&prescriptionifacev1.GetPrescriptionRequest{Id: ids["EXPIRED"]}))
	require.NoError(t, err)
	require.Equal(t, "Ani Wulandari", one.Msg.Prescription.CustomerName)
}
