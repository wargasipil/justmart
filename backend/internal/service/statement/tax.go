package statement

import (
	"context"
	"time"

	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// PPh Final UMKM (PP 55/2022): rate (default 0.5%) × the month's gross
// turnover (omzet bruto: completed sales minus the sales refunded that month,
// a month below zero counts as 0). The yearly free turnover (Rp 500 juta for an
// individual taxpayer) is used up by the year's months in order, every month
// of the year counting toward it, taxed or not. Months before the start month
// are not taxed.
//
// The tax accrues as the turnover comes in: a month that has ended carries
// round_half_up(taxable × rate); the running month carries the floor of the
// same on its turnover so far. A statement over [a, b) carries accrued(b) -
// accrued(a), which for a whole month is exactly that month's tax.

// TaxRule is the part of the settings the math needs.
type TaxRule struct {
	Enabled      bool
	RateBP       int64
	StartMonth   string // "YYYY-MM"
	FreeTurnover int64  // per calendar year
}

func ruleOf(st *financeifacev1.StatementSettings) TaxRule {
	return TaxRule{Enabled: st.PphFinalEnabled, RateBP: int64(st.PphFinalRateBp),
		StartMonth: st.PphFinalStartMonth, FreeTurnover: st.PphFinalFreeTurnover}
}

// MonthTax is one month's taxable turnover and tax, given the turnover of the
// year's earlier months (ytdBefore, months below zero already counted as 0).
// complete = the month has ended (rounded half up; the running month floors).
func (r TaxRule) MonthTax(month string, ytdBefore, turnover int64, complete bool) (taxable, tax int64) {
	if turnover < 0 {
		turnover = 0
	}
	over := func(v int64) int64 {
		if v > r.FreeTurnover {
			return v - r.FreeTurnover
		}
		return 0
	}
	taxable = over(ytdBefore+turnover) - over(ytdBefore)
	if !r.Enabled || r.StartMonth == "" || month < r.StartMonth {
		return taxable, 0
	}
	if complete {
		return taxable, (taxable*r.RateBP + 5000) / 10000
	}
	return taxable, taxable * r.RateBP / 10000
}

func monthStart(t time.Time) time.Time {
	t = t.In(time.Local)
	return time.Date(t.Year(), t.Month(), 1, 0, 0, 0, 0, time.Local)
}

// monthlyTurnover is the gross turnover per local month "YYYY-MM" of the sales
// completed / refunded in [from, to).
func monthlyTurnover(db *gorm.DB, from, to time.Time) (map[string]int64, error) {
	out := map[string]int64{}
	add := func(col string, sign int64, status []string) error {
		expr := common.LocalDayKeyExpr(db, col)
		var rows []struct {
			Dkey  string
			Total int64
		}
		if err := db.Model(&model.Sale{}).Select(expr+" AS dkey, COALESCE(SUM(total), 0) AS total").
			Where(col+" >= ? AND "+col+" < ? AND status IN ?", from, to, status).
			Group(expr).Scan(&rows).Error; err != nil {
			return err
		}
		for _, r := range rows {
			if len(r.Dkey) >= 7 {
				out[r.Dkey[:7]] += sign * r.Total
			}
		}
		return nil
	}
	if err := add("completed_at", 1, []string{"COMPLETED", "REFUNDED"}); err != nil {
		return nil, err
	}
	if err := add("refunded_at", -1, []string{"REFUNDED"}); err != nil {
		return nil, err
	}
	return out, nil
}

// taxMonth is one computed month.
type taxMonth struct {
	Month                  string
	Turnover, Taxable, Tax int64
	Complete               bool
}

// taxMonths computes every month from January of fromYear through the month
// holding the instant just before `to` (the running one partial).
func taxMonths(db *gorm.DB, rule TaxRule, fromYear int, to time.Time) ([]taxMonth, error) {
	start := time.Date(fromYear, 1, 1, 0, 0, 0, 0, time.Local)
	if !start.Before(to) {
		return nil, nil
	}
	turn, err := monthlyTurnover(db, start, to)
	if err != nil {
		return nil, err
	}
	var out []taxMonth
	var ytd int64
	for m := start; m.Before(to); m = m.AddDate(0, 1, 0) {
		if m.Month() == time.January {
			ytd = 0
		}
		key := m.Format("2006-01")
		t := turn[key]
		complete := !m.AddDate(0, 1, 0).After(to)
		taxable, tax := rule.MonthTax(key, ytd, t, complete)
		if t > 0 {
			ytd += t
		}
		out = append(out, taxMonth{Month: key, Turnover: t, Taxable: taxable, Tax: tax, Complete: complete})
	}
	return out, nil
}

// accruedTax is the PPh Final accrued before t.
func accruedTax(db *gorm.DB, rule TaxRule, t time.Time) (int64, error) {
	if !rule.Enabled || rule.StartMonth == "" {
		return 0, nil
	}
	sm, err := time.ParseInLocation("2006-01", rule.StartMonth, time.Local)
	if err != nil || !sm.Before(t) {
		return 0, nil
	}
	months, err := taxMonths(db, rule, sm.Year(), t)
	if err != nil {
		return 0, err
	}
	var sum int64
	for _, m := range months {
		sum += m.Tax
	}
	return sum, nil
}

// taxPaid sums tax payments made before t (zero t = none).
func taxPaid(db *gorm.DB, t time.Time) (int64, error) {
	var v int64
	err := db.Model(&model.TaxPayment{}).Select("COALESCE(SUM(amount), 0)").
		Where("paid_at < ?", t).Scan(&v).Error
	return v, err
}

// OwedForMonth is the tax still owed for one month as of now (PayTax's
// ceiling): that month's tax (partial while it runs) minus its payments.
func OwedForMonth(ctx context.Context, db *gorm.DB, month string, now time.Time) (int64, error) {
	st, err := LoadSettings(ctx, db)
	if err != nil {
		return 0, err
	}
	m, err := time.ParseInLocation("2006-01", month, time.Local)
	if err != nil {
		return 0, err
	}
	end := m.AddDate(0, 1, 0)
	if now.Before(end) {
		end = now
	}
	months, err := taxMonths(db.WithContext(ctx), ruleOf(st), m.Year(), end)
	if err != nil {
		return 0, err
	}
	var tax int64
	for _, x := range months {
		if x.Month == month {
			tax = x.Tax
		}
	}
	var paid int64
	if err := db.WithContext(ctx).Model(&model.TaxPayment{}).Select("COALESCE(SUM(amount), 0)").
		Where("period = ?", month).Scan(&paid).Error; err != nil {
		return 0, err
	}
	return tax - paid, nil
}
