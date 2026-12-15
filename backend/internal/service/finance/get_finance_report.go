package finance

import (
	"context"
	"sort"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// GetFinanceReport summarises money movement per local day or month over
// [from, to): the opening balance before the range, each kind's signed total
// per period, and the closing balance. It reads the entries directly (no
// rollup table): one SUM for the opening, one GROUP BY day+kind for the range.
// Periods follow when the money moved (occurred_at), so a back-dated entry
// lands on its own day.
func (s *FinanceService) GetFinanceReport(
	ctx context.Context,
	req *connect.Request[financeifacev1.GetFinanceReportRequest],
) (*connect.Response[financeifacev1.GetFinanceReportResponse], error) {
	if req.Msg.FromUnix <= 0 || req.Msg.ToUnix <= req.Msg.FromUnix {
		return nil, common.TokenError(connect.CodeInvalidArgument, "finance.range_invalid")
	}
	from, to := time.Unix(req.Msg.FromUnix, 0), time.Unix(req.Msg.ToUnix, 0)
	if to.Sub(from) > (maxReportDays+1)*24*time.Hour {
		return nil, common.TokenError(connect.CodeInvalidArgument, "finance.range_too_long")
	}
	monthly := req.Msg.Granularity == financeifacev1.ReportGranularity_REPORT_GRANULARITY_MONTH
	ids := common.DedupeIDs(req.Msg.AccountIds)
	db := s.db.WithContext(ctx)
	scope := func(q *gorm.DB) *gorm.DB {
		q = q.Model(&model.FinancialAccountEntry{})
		if len(ids) > 0 {
			q = q.Where("account_id IN ?", ids)
		}
		return q
	}

	// Per account: balance before the range, and the change inside it.
	type acctSum struct {
		AccountID string
		Total     int64
	}
	var openings, changes []acctSum
	if err := scope(db).Select("account_id, COALESCE(SUM(amount), 0) AS total").
		Where("occurred_at < ?", from).Group("account_id").Scan(&openings).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if err := scope(db).Select("account_id, COALESCE(SUM(amount), 0) AS total").
		Where("occurred_at >= ? AND occurred_at < ?", from, to).Group("account_id").Scan(&changes).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	// Per local day and kind inside the range.
	dayExpr := common.LocalDayKeyExpr(db, "occurred_at")
	var cells []struct {
		Dkey  string
		Kind  string
		Total int64
	}
	if err := scope(db).Select(dayExpr+" AS dkey, kind, COALESCE(SUM(amount), 0) AS total").
		Where("occurred_at >= ? AND occurred_at < ?", from, to).
		Group(dayExpr + ", kind").Scan(&cells).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	periodOf := func(day string) string {
		if monthly && len(day) >= 7 {
			return day[:7]
		}
		return day
	}
	byPeriod := map[string]*financeifacev1.FinanceReportRow{}
	var periods []string
	for _, p := range enumeratePeriods(from, to, monthly) {
		byPeriod[p] = &financeifacev1.FinanceReportRow{Period: p}
		periods = append(periods, p)
	}
	total := &financeifacev1.FinanceReportRow{}
	for _, c := range cells {
		row, ok := byPeriod[periodOf(c.Dkey)]
		if !ok { // an edge day the enumeration did not produce (zone shift)
			row = &financeifacev1.FinanceReportRow{Period: periodOf(c.Dkey)}
			byPeriod[row.Period] = row
			periods = append(periods, row.Period)
		}
		addKind(row, c.Kind, c.Total)
		addKind(total, c.Kind, c.Total)
	}
	sort.Strings(periods)

	var opening int64
	for _, o := range openings {
		opening += o.Total
	}
	resp := &financeifacev1.GetFinanceReportResponse{}
	running := opening
	for _, p := range periods {
		row := byPeriod[p]
		row.OpeningBalance = running
		row.ClosingBalance = running + row.Change
		running = row.ClosingBalance
		resp.Rows = append(resp.Rows, row)
	}
	total.OpeningBalance = opening
	total.ClosingBalance = opening + total.Change
	resp.Total = total

	// Per account over the whole range: requested ids, else every account
	// that had money before or during it.
	perAcct := map[string]*financeifacev1.FinanceReportAccountRow{}
	get := func(id string) *financeifacev1.FinanceReportAccountRow {
		if r, ok := perAcct[id]; ok {
			return r
		}
		r := &financeifacev1.FinanceReportAccountRow{AccountId: id}
		perAcct[id] = r
		return r
	}
	for _, id := range ids {
		get(id)
	}
	for _, o := range openings {
		get(o.AccountID).OpeningBalance = o.Total
	}
	for _, c := range changes {
		get(c.AccountID).Change = c.Total
	}
	acctIDs := make([]string, 0, len(perAcct))
	for id := range perAcct {
		acctIDs = append(acctIDs, id)
	}
	sort.Strings(acctIDs)
	for _, id := range acctIDs {
		r := perAcct[id]
		r.ClosingBalance = r.OpeningBalance + r.Change
		resp.Accounts = append(resp.Accounts, r)
	}
	return connect.NewResponse(resp), nil
}

func addKind(row *financeifacev1.FinanceReportRow, kind string, v int64) {
	switch kind {
	case kindOpening:
		row.OpeningEntries += v
	case kindSale:
		row.Sales += v
	case kindSaleRefund:
		row.SaleRefunds += v
	case kindSupplierPayment:
		row.SupplierPayments += v
	case kindTransfer:
		row.Transfers += v
	case kindCapital:
		row.Capital += v
	case kindAdjustment:
		row.Adjustments += v
	case kindIncome:
		row.Income += v
	case kindExpense, kindTransferFee:
		row.Expenses += v
	case kindReceivable:
		row.Receivables += v
	case kindFixedAsset:
		row.FixedAssets += v
	case kindTaxPayment:
		row.TaxPayments += v
	}
	row.Change += v
}

// enumeratePeriods lists every local day (or month) touching [from, to), so a
// period with no movement still shows its balance.
func enumeratePeriods(from, to time.Time, monthly bool) []string {
	from, to = from.In(time.Local), to.In(time.Local)
	var out []string
	if monthly {
		m := time.Date(from.Year(), from.Month(), 1, 0, 0, 0, 0, time.Local)
		for m.Before(to) {
			out = append(out, m.Format("2006-01"))
			m = m.AddDate(0, 1, 0)
		}
		return out
	}
	d := time.Date(from.Year(), from.Month(), from.Day(), 0, 0, 0, 0, time.Local)
	for d.Before(to) {
		out = append(out, d.Format("2006-01-02"))
		d = d.AddDate(0, 0, 1)
	}
	return out
}
