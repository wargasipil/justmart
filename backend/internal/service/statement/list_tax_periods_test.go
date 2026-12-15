package statement_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/statement"
)

// PPh Final math (PP 55/2022): 0.5% of the month's turnover; a month below
// zero counts as 0; the yearly free turnover is used up in order; months
// before the start month and a switched-off tax carry nothing; the running
// month floors, an ended month rounds half up.
// acceptance: RPT-9
func TestMonthTax_PPhFinalMath(t *testing.T) {
	t.Parallel()
	r := statement.TaxRule{Enabled: true, RateBP: 50, StartMonth: "2026-01"}
	_, tax := r.MonthTax("2026-03", 0, 10_000_000, true)
	require.Equal(t, int64(50_000), tax)
	_, tax = r.MonthTax("2026-03", 0, 1_000_100, true) // 5000.5 -> 5001
	require.Equal(t, int64(5_001), tax)
	_, tax = r.MonthTax("2026-03", 0, 1_000_100, false) // running month floors
	require.Equal(t, int64(5_000), tax)
	_, tax = r.MonthTax("2026-03", 0, -400_000, true)
	require.Zero(t, tax)
	_, tax = r.MonthTax("2025-12", 0, 10_000_000, true) // before the start month
	require.Zero(t, tax)

	off := r
	off.Enabled = false
	_, tax = off.MonthTax("2026-03", 0, 10_000_000, true)
	require.Zero(t, tax)

	rate := r
	rate.RateBP = 100 // 1%
	_, tax = rate.MonthTax("2026-03", 0, 10_000_000, true)
	require.Equal(t, int64(100_000), tax)

	free := r
	free.FreeTurnover = 500_000_000
	taxable, tax := free.MonthTax("2026-06", 450_000_000, 100_000_000, true) // crosses the free amount
	require.Equal(t, int64(50_000_000), taxable)
	require.Equal(t, int64(250_000), tax)
	taxable, _ = free.MonthTax("2026-02", 100_000_000, 100_000_000, true) // still under it
	require.Zero(t, taxable)
}

// backdate moves a completed sale's completion to `at`.
func (s *shop) backdate(t *testing.T, saleID string, at time.Time) {
	t.Helper()
	require.NoError(t, s.db.Model(&model.Sale{}).Where("id = ?", saleID).
		Updates(map[string]any{"completed_at": at, "created_at": at}).Error)
}

// PPh Final accrues per month as Beban pajak and Utang pajak; a payment for
// a month lowers Utang pajak; the tax month list shows turnover, tax and what
// was paid; the balance sheet still balances.
// acceptance: RPT-4
func TestStatements_PPhFinalAccruesAndPaymentsClearIt(t *testing.T) {
	t.Parallel()
	s := newShop(t)
	kas := s.cash(t, "Kas", 0)
	s.takings(t, kas)
	prod := s.product(t, "P1", 100_000)
	s.restock(t, s.supplier(t, "S1"), prod, 100, 40_000)

	thisMonth := time.Date(time.Now().Year(), time.Now().Month(), 1, 0, 0, 0, 0, time.Local)
	lastMonth := thisMonth.AddDate(0, -1, 0)
	_, err := s.st.SetStatementSettings(s.ctx, connect.NewRequest(&pb.SetStatementSettingsRequest{Settings: &pb.StatementSettings{
		PphFinalEnabled: true, PphFinalRateBp: 50, PphFinalStartMonth: lastMonth.Format("2006-01")}}))
	require.NoError(t, err)

	old := s.cashSale(t, prod, 10, 1_000_000)
	s.backdate(t, old, lastMonth.AddDate(0, 0, 2))
	s.cashSale(t, prod, 3, 300_000)
	s.applyEvents(t)

	// Last month alone: its whole tax.
	r := s.statements(t, lastMonth, thisMonth)
	requireBalanced(t, r)
	require.Equal(t, int64(5_000), r.Income.IncomeTax)
	require.Equal(t, int64(5_000), r.Balance.TaxPayable)

	_, err = s.fin.PayTax(s.ctx, connect.NewRequest(&pb.PayTaxRequest{Period: lastMonth.Format("2006-01"),
		AccountId: kas, Amount: 5_000, Ntpn: "NTPN1"}))
	require.NoError(t, err)

	tomorrow := midnight(time.Now()).AddDate(0, 0, 1)
	r = s.statements(t, lastMonth, tomorrow)
	requireBalanced(t, r)
	require.Equal(t, int64(5_000+1_500), r.Income.IncomeTax)
	require.Equal(t, int64(1_500), r.Balance.TaxPayable, "last month paid, this month's tax so far owed")
	require.Equal(t, int64(5_000), r.CashFlow.TaxesPaid)

	list, err := s.st.ListTaxPeriods(s.ctx, connect.NewRequest(&pb.ListTaxPeriodsRequest{Year: int32(time.Now().Year())}))
	require.NoError(t, err)
	byMonth := map[string]*pb.TaxPeriod{}
	for _, p := range list.Msg.Periods {
		byMonth[p.Period] = p
	}
	if lastMonth.Year() == time.Now().Year() {
		lm := byMonth[lastMonth.Format("2006-01")]
		require.Equal(t, int64(1_000_000), lm.Turnover)
		require.Equal(t, int64(5_000), lm.Tax)
		require.Equal(t, int64(5_000), lm.Paid)
		require.Zero(t, lm.Outstanding)
		require.Len(t, lm.Payments, 1)
		require.Equal(t, "NTPN1", lm.Payments[0].Ntpn)
		require.Equal(t, thisMonth.AddDate(0, 0, 14).Format("2006-01-02"), lm.PayDue)
	}
	cur := byMonth[thisMonth.Format("2006-01")]
	require.Equal(t, int64(300_000), cur.Turnover)
	require.Equal(t, int64(1_500), cur.Outstanding)
}

// ListTaxPeriods refuses a year in the future; with the tax off every month
// carries no tax.
func TestListTaxPeriods_OffAndBadYear(t *testing.T) {
	t.Parallel()
	s := newShop(t)
	_, err := s.st.ListTaxPeriods(s.ctx, connect.NewRequest(&pb.ListTaxPeriodsRequest{Year: int32(time.Now().Year() + 1)}))
	requireToken(t, err, connect.CodeInvalidArgument, "statement.year_invalid")
	list, err := s.st.ListTaxPeriods(s.ctx, connect.NewRequest(&pb.ListTaxPeriodsRequest{}))
	require.NoError(t, err)
	require.Len(t, list.Msg.Periods, int(time.Now().Month()))
	require.Zero(t, list.Msg.TotalTax)
	require.False(t, list.Msg.Settings.PphFinalEnabled)
}
