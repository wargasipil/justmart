package prescription_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	prescriptionifacev1 "github.com/justmart/backend/gen/prescription_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
)

// Typed errors (docs/errors.md, card E2): the prescription form's refusals
// name the field (so the form puts them there), the dates and the Rx number.
// Engine-agnostic: passes on SQLite and Postgres.

func rxErrOf(t *testing.T, err error, token string) *prescriptionifacev1.PrescriptionServiceErr {
	t.Helper()
	require.Error(t, err)
	require.Equal(t, token, errs.Token(err), err.Error())
	pe, ok := errs.Detail[*prescriptionifacev1.PrescriptionServiceErr](err)
	require.True(t, ok, "want a PrescriptionServiceErr detail, got %v", err)
	return pe
}

// acceptance: ERR-19
func TestTypedErrors_PrescriptionRefusalsCarryData(t *testing.T) {
	t.Parallel()
	env := newRxEnv(t)
	cust := seedCustomer(t, env.db, "Budi")
	prod := seedProduct(t, env.db, "AMX", "Amoxicillin", true)
	item := []*prescriptionifacev1.PrescriptionItemInput{{ProductId: prod, PrescribedQty: 10}}
	create := func(r *prescriptionifacev1.CreatePrescriptionRequest) error {
		_, err := env.svc.CreatePrescription(env.ctx, connect.NewRequest(r))
		return err
	}

	field := func(err error, token, want, rule string) {
		t.Helper()
		require.Equal(t, token, errs.Token(err), err)
		inv := errs.CommonOf(err).GetInvalidField()
		require.Equal(t, want, inv.GetField())
		require.Equal(t, rule, inv.GetRule())
	}
	field(create(&prescriptionifacev1.CreatePrescriptionRequest{IssuerName: "dr. A", IssuedAt: daysAgo(0), Items: item}),
		"prescription.customer_required", "customer_id", "required")
	field(create(&prescriptionifacev1.CreatePrescriptionRequest{CustomerId: cust, IssuedAt: daysAgo(0), Items: item}),
		"prescription.issuer_required", "issuer_name", "required")
	field(create(&prescriptionifacev1.CreatePrescriptionRequest{CustomerId: cust, IssuerName: "dr. A", IssuedAt: daysAgo(0)}),
		"prescription.items_required", "prescription_items", "required")
	field(create(&prescriptionifacev1.CreatePrescriptionRequest{CustomerId: cust, IssuerName: "dr. A", Items: item}),
		"prescription.issued_at_required", "issued_at", "required")
	err := create(&prescriptionifacev1.CreatePrescriptionRequest{CustomerId: cust, IssuerName: "dr. A", IssuedAt: "kemarin", Items: item})
	field(err, "prescription.date_invalid", "issued_at", "date")
	require.Equal(t, "kemarin", errs.CommonOf(err).GetInvalidField().GetValue())
	field(create(&prescriptionifacev1.CreatePrescriptionRequest{CustomerId: cust, IssuerName: "dr. A", IssuedAt: daysAgo(0), Items: []*prescriptionifacev1.PrescriptionItemInput{{ProductId: prod}}}),
		"prescription.qty_invalid", "prescribed_qty", "min")

	err = create(&prescriptionifacev1.CreatePrescriptionRequest{CustomerId: cust, IssuerName: "dr. A", IssuedAt: daysAgo(0), ExpiresAt: daysAgo(5), Items: item})
	eb := rxErrOf(t, err, "prescription.expires_before_issued").GetExpiresBeforeIssued()
	require.Equal(t, daysAgo(0), time.Unix(eb.GetIssuedUnix(), 0).UTC().Format("2006-01-02"))
	require.Equal(t, daysAgo(5), time.Unix(eb.GetExpiresUnix(), 0).UTC().Format("2006-01-02"))

	// Dispensed: editing names the Rx number.
	rx := createRx(t, env, 5)
	require.NoError(t, env.db.Model(&model.PrescriptionItem{}).Where("prescription_id = ?", rx.Id).Update("dispensed_qty", 1).Error)
	_, err = env.svc.UpdatePrescription(env.ctx, connect.NewRequest(&prescriptionifacev1.UpdatePrescriptionRequest{Id: rx.Id, IssuerName: "dr. B", IssuedAt: daysAgo(0)}))
	ad := rxErrOf(t, err, "prescription.already_dispensed").GetAlreadyDispensed()
	require.Equal(t, rx.Id, ad.GetPrescriptionId())
	require.Equal(t, rx.RxNo, ad.GetRxNo())

	// Voided: editing names its status.
	rx2 := createRx(t, env, 5)
	_, err = env.svc.VoidPrescription(env.ctx, connect.NewRequest(&prescriptionifacev1.VoidPrescriptionRequest{Id: rx2.Id}))
	require.NoError(t, err)
	_, err = env.svc.UpdatePrescription(env.ctx, connect.NewRequest(&prescriptionifacev1.UpdatePrescriptionRequest{Id: rx2.Id, IssuerName: "dr. B", IssuedAt: daysAgo(0)}))
	ne := rxErrOf(t, err, "prescription.not_active").GetNotEditable()
	require.Equal(t, rx2.RxNo, ne.GetRxNo())
	require.Equal(t, "VOIDED", ne.GetStatus())

	missing := "00000000-0000-0000-0000-00000000dead"
	_, err = env.svc.GetPrescription(env.ctx, connect.NewRequest(&prescriptionifacev1.GetPrescriptionRequest{Id: missing}))
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(err))
	nf := errs.CommonOf(err).GetNotFound()
	require.Equal(t, "prescription", nf.GetEntity())
	require.Equal(t, missing, nf.GetId())
}
