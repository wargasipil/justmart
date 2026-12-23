package finance

import (
	"context"
	"regexp"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/statement"
)

var taxMonthRe = regexp.MustCompile(`^\d{4}-(0[1-9]|1[0-2])$`)

// PayTax records a PPh Final payment (setoran) for a tax month: a TAX_PAYMENT
// entry out of an active account and a tax_payments row, which lowers Utang
// pajak. The month must have started; the amount may not exceed what is still
// owed for it (statement.OwedForMonth: that month's tax so far minus its
// payments); the date (0 = now) may not be in the future or the closed period.
func (s *FinanceService) PayTax(
	ctx context.Context,
	req *connect.Request[financeifacev1.PayTaxRequest],
) (*connect.Response[financeifacev1.PayTaxResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	m := req.Msg
	period := strings.TrimSpace(m.Period)
	if !taxMonthRe.MatchString(period) {
		return nil, errs.Invalid("statement.month_invalid", &errorifacev1.InvalidFieldErr{Field: "period", Rule: "month", Value: period})
	}
	start, _ := time.ParseInLocation("2006-01", period, time.Local)
	if start.After(s.now()) {
		return nil, errs.Invalid("statement.month_invalid", &errorifacev1.InvalidFieldErr{Field: "period", Rule: "not_future", Value: period})
	}
	if m.Amount <= 0 {
		return nil, errAmount("amount", 1)
	}
	var resp financeifacev1.PayTaxResponse
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		when, err := s.postableAt(tx, m.PaidOn)
		if err != nil {
			return err
		}
		owed, err := statement.OwedForMonth(ctx, tx, period, s.now())
		if err != nil {
			return common.AsConnectErr(err)
		}
		if m.Amount > owed {
			return errTaxOverpaid(start, owed, m.Amount)
		}
		acc, err := lockAccount(tx, m.AccountId)
		if err != nil {
			return err
		}
		if acc.Status != statusActive {
			return errArchived(acc)
		}
		p := model.TaxPayment{
			Period: period, Amount: m.Amount, AccountID: acc.ID, PaidAt: when,
			Ntpn: strings.TrimSpace(m.Ntpn), Note: strings.TrimSpace(m.Note), ActorID: caller.UserID,
		}
		if err := tx.Create(&p).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		note := "PPh Final " + period
		if p.Note != "" {
			note += " - " + p.Note
		}
		e, err := post(tx, acc, entryArgs{Kind: kindTaxPayment, Amount: -m.Amount, OccurredAt: when,
			Note: note, ActorID: caller.UserID, TaxPaymentID: p.ID})
		if err != nil {
			return err
		}
		p.EntryID = &e.ID
		if err := tx.Model(&p).Update("entry_id", e.ID).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		entries, err := entriesOut(tx, e)
		if err != nil {
			return err
		}
		resp.Payment = statement.TaxPaymentToProto(&p)
		resp.Entry = entries[0]
		return nil
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&resp), nil
}
