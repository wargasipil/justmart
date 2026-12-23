package statement

import (
	"context"
	"strconv"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// ListTaxPeriods lists one year's tax months (January through the running
// month, or December for a past year): turnover, PPh Final, what was paid and
// what is still owed, with the pay (15th) and report (20th) due dates of the
// next month and the payments themselves.
func (s *Service) ListTaxPeriods(
	ctx context.Context,
	req *connect.Request[financeifacev1.ListTaxPeriodsRequest],
) (*connect.Response[financeifacev1.ListTaxPeriodsResponse], error) {
	db := s.db.WithContext(ctx)
	now := s.now().In(time.Local)
	year := int(req.Msg.Year)
	if year == 0 {
		year = now.Year()
	}
	if year < 2000 || year > now.Year() {
		return nil, errs.Invalid("statement.year_invalid", &errorifacev1.InvalidFieldErr{
			Field: "year", Rule: "range", Min: 2000, Max: int64(now.Year()), Value: strconv.Itoa(year),
		})
	}
	settings, err := LoadSettings(ctx, db)
	if err != nil {
		return nil, err
	}
	end := time.Date(year+1, 1, 1, 0, 0, 0, 0, time.Local)
	if now.Before(end) {
		end = now
	}
	periods, err := periodsOf(db, ruleOf(settings), year, end)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	resp := &financeifacev1.ListTaxPeriodsResponse{Periods: periods, Settings: settings}
	for _, p := range periods {
		resp.TotalTax += p.Tax
		resp.TotalPaid += p.Paid
		resp.TotalOutstanding += p.Outstanding
	}
	return connect.NewResponse(resp), nil
}

// periodsOf builds the TaxPeriod rows of year's months that started before end.
func periodsOf(db *gorm.DB, rule TaxRule, year int, end time.Time) ([]*financeifacev1.TaxPeriod, error) {
	months, err := taxMonths(db, rule, year, end)
	if err != nil {
		return nil, err
	}
	var pays []model.TaxPayment
	if err := db.Where("period LIKE ?", itoa4(year)+"-%").Order("paid_at, id").Find(&pays).Error; err != nil {
		return nil, err
	}
	byMonth := map[string][]*financeifacev1.TaxPayment{}
	for i := range pays {
		byMonth[pays[i].Period] = append(byMonth[pays[i].Period], TaxPaymentToProto(&pays[i]))
	}
	out := make([]*financeifacev1.TaxPeriod, 0, len(months))
	for _, m := range months {
		start, _ := time.ParseInLocation("2006-01", m.Month, time.Local)
		next := start.AddDate(0, 1, 0)
		p := &financeifacev1.TaxPeriod{
			Period:          m.Month,
			Turnover:        m.Turnover,
			TaxableTurnover: m.Taxable,
			Tax:             m.Tax,
			PayDue:          next.AddDate(0, 0, 14).Format(DateLayout),
			ReportDue:       next.AddDate(0, 0, 19).Format(DateLayout),
			Payments:        byMonth[m.Month],
		}
		for _, x := range p.Payments {
			p.Paid += x.Amount
		}
		if p.Tax > p.Paid {
			p.Outstanding = p.Tax - p.Paid
		}
		out = append(out, p)
	}
	return out, nil
}

// owedMonths lists the months with tax still owed as of t (the notes).
func owedMonths(db *gorm.DB, rule TaxRule, t time.Time) ([]*financeifacev1.TaxPeriod, error) {
	if !rule.Enabled || rule.StartMonth == "" {
		return nil, nil
	}
	sm, err := time.ParseInLocation("2006-01", rule.StartMonth, time.Local)
	if err != nil || !sm.Before(t) {
		return nil, nil
	}
	var out []*financeifacev1.TaxPeriod
	for y := sm.Year(); y <= t.In(time.Local).Year(); y++ {
		end := time.Date(y+1, 1, 1, 0, 0, 0, 0, time.Local)
		if t.Before(end) {
			end = t
		}
		ps, err := periodsOf(db, rule, y, end)
		if err != nil {
			return nil, err
		}
		for _, p := range ps {
			// paid before t only
			var paid int64
			var kept []*financeifacev1.TaxPayment
			for _, x := range p.Payments {
				if x.PaidAt < t.Unix() {
					paid += x.Amount
					kept = append(kept, x)
				}
			}
			p.Paid, p.Payments = paid, kept
			p.Outstanding = p.Tax - paid
			if p.Outstanding != 0 {
				out = append(out, p)
			}
		}
	}
	return out, nil
}

func itoa4(y int) string {
	return time.Date(y, 1, 1, 0, 0, 0, 0, time.UTC).Format("2006")
}

// TaxPaymentToProto converts a tax payment row.
func TaxPaymentToProto(p *model.TaxPayment) *financeifacev1.TaxPayment {
	return &financeifacev1.TaxPayment{
		Id:        p.ID,
		Period:    p.Period,
		Amount:    p.Amount,
		AccountId: p.AccountID,
		EntryId:   common.Deref(p.EntryID),
		PaidAt:    p.PaidAt.Unix(),
		Ntpn:      p.Ntpn,
		Note:      p.Note,
		ActorId:   p.ActorID,
		CreatedAt: p.CreatedAt.Unix(),
	}
}
