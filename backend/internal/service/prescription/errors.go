package prescription

import (
	"time"

	"connectrpc.com/connect"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	prescriptionifacev1 "github.com/justmart/backend/gen/prescription_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// The prescription service's typed errors (docs/errors.md, card E2).

func rxErr(code connect.Code, token string, e *prescriptionifacev1.PrescriptionServiceErr) *connect.Error {
	return errs.New(code, token, e)
}

func errDateInvalid(field, value string) *connect.Error {
	return errs.Invalid("prescription.date_invalid", &errorifacev1.InvalidFieldErr{Field: field, Rule: "date", Value: value})
}

func errExpiresBeforeIssued(issued, expires time.Time) *connect.Error {
	return rxErr(connect.CodeInvalidArgument, "prescription.expires_before_issued", &prescriptionifacev1.PrescriptionServiceErr{
		Error: &prescriptionifacev1.PrescriptionServiceErr_ExpiresBeforeIssued{ExpiresBeforeIssued: &prescriptionifacev1.ExpiresBeforeIssuedErr{
			IssuedUnix: issued.Unix(), ExpiresUnix: expires.Unix(),
		}},
	})
}

func errAlreadyDispensed(rx *model.Prescription) *connect.Error {
	return rxErr(connect.CodeFailedPrecondition, "prescription.already_dispensed", &prescriptionifacev1.PrescriptionServiceErr{
		Error: &prescriptionifacev1.PrescriptionServiceErr_AlreadyDispensed{AlreadyDispensed: &prescriptionifacev1.AlreadyDispensedErr{
			PrescriptionId: rx.ID, RxNo: common.Deref(rx.RxNo),
		}},
	})
}

func errNotEditable(rx *model.Prescription) *connect.Error {
	return rxErr(connect.CodeFailedPrecondition, "prescription.not_active", &prescriptionifacev1.PrescriptionServiceErr{
		Error: &prescriptionifacev1.PrescriptionServiceErr_NotEditable{NotEditable: &prescriptionifacev1.PrescriptionNotEditableErr{
			PrescriptionId: rx.ID, RxNo: common.Deref(rx.RxNo), Status: computeRxStatus(rx, time.Now()),
		}},
	})
}
