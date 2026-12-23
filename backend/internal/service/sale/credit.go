package sale

import (
	"errors"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// Credit sales ("Tempo / Belum lunas"). A sale completed on credit keeps a due
// date (a shop-local "YYYY-MM-DD") and settled_amount, the money received so
// far: the down payment at completion plus every SalePayment after it. What is
// still owed (outstanding) is total - settled_amount while the sale stays
// COMPLETED; a refund cancels it. Money only reaches Keuangan through events
// (sale_completed for the down payment, sale_payment_received for each later
// payment), never by a direct call.

// dueDateLayout is the format of sales.due_date.
const dueDateLayout = "2006-01-02"

// localToday is today's shop-local date, the day due dates are judged by.
func localToday(now time.Time) string { return now.In(time.Local).Format(dueDateLayout) }

// parseDueDate validates a due date for a credit sale completed at now: a
// real calendar day, today or later.
func parseDueDate(s string, now time.Time) (string, error) {
	s = strings.TrimSpace(s)
	if s == "" {
		return "", errs.Required("sale.credit_due_date_required", "due_date")
	}
	d, err := time.ParseInLocation(dueDateLayout, s, time.Local)
	if err != nil {
		return "", errs.Invalid("sale.credit_due_date_invalid", &errorifacev1.InvalidFieldErr{Field: "due_date", Rule: "date", Value: s})
	}
	out := d.Format(dueDateLayout)
	if out < localToday(now) {
		return "", saleErr(connect.CodeInvalidArgument, "sale.credit_due_date_past", &posifacev1.SaleServiceErr{
			Error: &posifacev1.SaleServiceErr_CreditDueDatePast{CreditDueDatePast: &posifacev1.CreditDueDatePastErr{
				DueUnix: d.Unix(), TodayUnix: unixOfDay(localToday(now)),
			}},
		})
	}
	return out, nil
}

// saleOutstanding is what is still owed on a sale: only a COMPLETED credit
// sale owes anything.
func saleOutstanding(s *model.Sale) int64 {
	if !s.IsCredit || s.Status != saleStatusCompleted || s.SettledAmount >= s.Total {
		return 0
	}
	return s.Total - s.SettledAmount
}

// salePaymentStatus is Lunas / Belum lunas / Lewat tempo for a COMPLETED sale
// (UNSPECIFIED otherwise). On its due date a sale is not yet overdue.
func salePaymentStatus(s *model.Sale, today string) posifacev1.SalePaymentStatus {
	if s.Status != saleStatusCompleted {
		return posifacev1.SalePaymentStatus_SALE_PAYMENT_STATUS_UNSPECIFIED
	}
	if saleOutstanding(s) == 0 {
		return posifacev1.SalePaymentStatus_SALE_PAYMENT_STATUS_PAID
	}
	if s.DueDate != "" && s.DueDate < today {
		return posifacev1.SalePaymentStatus_SALE_PAYMENT_STATUS_OVERDUE
	}
	return posifacev1.SalePaymentStatus_SALE_PAYMENT_STATUS_UNPAID
}

// applyPaymentStatus narrows a `sales` query to one payment status (the SQL
// twin of salePaymentStatus). UNPAID matches every credit sale with money
// still owed, overdue ones included (the "Belum lunas" chip).
func applyPaymentStatus(q *gorm.DB, st posifacev1.SalePaymentStatus, today string) *gorm.DB {
	owed := "is_credit AND settled_amount < total"
	switch st {
	case posifacev1.SalePaymentStatus_SALE_PAYMENT_STATUS_PAID:
		return q.Where("status = ? AND NOT ("+owed+")", saleStatusCompleted)
	case posifacev1.SalePaymentStatus_SALE_PAYMENT_STATUS_UNPAID:
		return q.Where("status = ? AND "+owed, saleStatusCompleted)
	case posifacev1.SalePaymentStatus_SALE_PAYMENT_STATUS_OVERDUE:
		return q.Where("status = ? AND "+owed+" AND due_date <> '' AND due_date < ?", saleStatusCompleted, today)
	}
	return q
}

// loadSalePayments reads the payments received on the given sales, oldest
// first, keyed by sale id.
func loadSalePayments(tx *gorm.DB, saleIDs ...string) (map[string][]model.SalePayment, error) {
	out := map[string][]model.SalePayment{}
	if len(saleIDs) == 0 {
		return out, nil
	}
	var rows []model.SalePayment
	if err := tx.Where("sale_id IN ?", saleIDs).Order("paid_at").Order("created_at").Order("id").
		Find(&rows).Error; err != nil {
		return nil, err
	}
	for _, r := range rows {
		out[r.SaleID] = append(out[r.SaleID], r)
	}
	return out, nil
}

func salePaymentToProto(p *model.SalePayment) *posifacev1.SalePayment {
	return &posifacev1.SalePayment{
		Id:            p.ID,
		SaleId:        p.SaleID,
		Amount:        p.Amount,
		AccountId:     common.Deref(p.AccountID),
		PaymentSource: paymentSourceFromString(p.PaymentSource),
		PaidAt:        p.PaidAt.Unix(),
		Note:          p.Note,
		UserId:        p.UserID,
		CreatedAt:     p.CreatedAt.Unix(),
	}
}

// checkAccountPostable refuses a payment into an account that does not exist
// or is archived (the same rule as a supplier payment).
func checkAccountPostable(tx *gorm.DB, accountID string) error {
	var acc model.FinancialAccount
	if err := tx.Select("id, name, status").Where("id = ?", accountID).First(&acc).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return errs.NotFound("finance.account_not_found", "account", accountID, "")
		}
		return connect.NewError(connect.CodeInternal, err)
	}
	if acc.Status != "ACTIVE" {
		return errs.Archived("finance.account_archived", "account", acc.ID, acc.Name)
	}
	return nil
}
