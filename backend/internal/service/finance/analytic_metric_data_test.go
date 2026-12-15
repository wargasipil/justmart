package finance_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
	metricifacev1 "github.com/justmart/backend/gen/metric_iface/v1"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/metric"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/finance"
	"github.com/justmart/backend/internal/service/servicetest"
)

// The finance metric (CLAUDE.md "Analytics"): Accounts, read live from the Keuangan ledger. Dates are computed from
// today, never literals: a span never reaches past today, so a literal would drift into a different answer.

const accountsMetric = "metrics/finance/accounts"

type analyticEnv struct {
	*env
	an  *finance.FinanceAnalytic
	reg *events.Registry
}

func newAnalyticEnv(t *testing.T) *analyticEnv {
	t.Helper()
	e := newEnv(t)
	return &analyticEnv{env: e, an: finance.NewFinanceAnalytic(e.db), reg: e.registry()}
}

// day is the local calendar day n days from today (negative = past).
func day(n int) string {
	now := time.Now()
	return time.Date(now.Year(), now.Month(), now.Day()+n, 0, 0, 0, 0, time.Local).Format(metric.DayLayout)
}

// moment is local hh:mm on the day n days from today, as unix seconds.
func moment(n, hour, minute int) int64 {
	now := time.Now()
	return time.Date(now.Year(), now.Month(), now.Day()+n, hour, minute, 0, 0, time.Local).Unix()
}

func dateRange(from, to string) *metricifacev1.FilterItem {
	return &metricifacev1.FilterItem{F: &metricifacev1.FilterItem_DateRangeFilter{
		DateRangeFilter: &metricifacev1.DateRangeFilter{DateMin: from, DateMax: to}}}
}

func accountFilter(ids ...string) *metricifacev1.FilterItem {
	return &metricifacev1.FilterItem{F: &metricifacev1.FilterItem_AccountFilter{
		AccountFilter: &metricifacev1.AccountFilter{AccountIds: ids}}}
}

func idKeys(ids ...string) *metricifacev1.MetricKeys {
	return &metricifacev1.MetricKeys{K: &metricifacev1.MetricKeys_Ids{Ids: &metricifacev1.IDList{Ids: ids}}}
}

func dayKeys(days ...string) *metricifacev1.MetricKeys {
	return &metricifacev1.MetricKeys{K: &metricifacev1.MetricKeys_Days{Days: &metricifacev1.DayList{Days: days}}}
}

func (e *analyticEnv) data(t *testing.T, ctx context.Context, group metricifacev1.GroupType, keys *metricifacev1.MetricKeys,
	filters ...*metricifacev1.FilterItem) *pb.MetricDataResponse {
	t.Helper()
	resp, err := e.an.MetricData(ctx, connect.NewRequest(&pb.MetricDataRequest{
		GroupBy: group, Filters: filters, Keys: keys, MetricIds: []string{accountsMetric}}))
	require.NoError(t, err)
	require.Len(t, resp.Msg.MetricDatas, 1)
	return resp.Msg
}

func (e *analyticEnv) summary(t *testing.T, filters ...*metricifacev1.FilterItem) *pb.FinanceAccountsMetric {
	t.Helper()
	m := e.data(t, e.ctx, metricifacev1.GroupType_GROUP_TYPE_SUMMARY, nil, filters...).MetricDatas[0].GetFinanceAccountsSummary()
	require.NotNil(t, m, "the headline case")
	return m
}

func (e *analyticEnv) rows(t *testing.T, group metricifacev1.GroupType, keys *metricifacev1.MetricKeys,
	filters ...*metricifacev1.FilterItem) map[string]*pb.FinanceAccountsMetric {
	t.Helper()
	return e.data(t, e.ctx, group, keys, filters...).MetricDatas[0].GetFinanceAccountsByKey().GetItems()
}

// apply posts a money event the way the bus does: enqueued in its own transaction, then applied by Keuangan.
func (e *analyticEnv) apply(t *testing.T, topic string, payload any) {
	t.Helper()
	id := enqueue(t, e.db, topic, payload)
	applied, err := e.reg.Apply(context.Background(), e.db, finance.SubscriberName, id)
	require.NoError(t, err)
	require.True(t, applied)
}

func (e *analyticEnv) capital(t *testing.T, accountID string, dir pb.CapitalDirection, amount, on int64) {
	t.Helper()
	_, err := e.svc.RecordCapital(e.ctx, connect.NewRequest(&pb.RecordCapitalRequest{
		AccountId: accountID, Direction: dir, Amount: amount, OccurredOn: on}))
	require.NoError(t, err)
}

// ledger is one week of a shop's money, on two accounts:
//
//	day −10  Kas opened with 100.000 (back-dated); BCA opened with 0
//	day −5   capital 50.000 into Kas; 30.000 moved Kas → BCA
//	day −3   00:30, capital 5.000 out of BCA (a local day's first half hour belongs to that day)
//	day −2   a sale of 42.000 into Kas (event)
//	day −1   that sale refunded out of Kas (event); a supplier paid 10.000 from BCA (event)
//	today    Kas counted at 119.000, one short: an adjustment of 1.000 out
//
// Kas closes at 119.000 and BCA at 15.000.
type ledger struct {
	kas, bca string
}

func (e *analyticEnv) seedLedger(t *testing.T) ledger {
	t.Helper()
	kas := e.create(t, &pb.CreateAccountRequest{Type: pb.AccountType_ACCOUNT_TYPE_CASH, Name: "Kas",
		OpeningBalance: 100_000, OpeningOn: moment(-10, 9, 0)}).Id
	bca := e.create(t, &pb.CreateAccountRequest{Type: pb.AccountType_ACCOUNT_TYPE_BANK, Name: "BCA",
		Provider: "BCA", AccountNumber: "123", OpeningOn: moment(-10, 9, 0)}).Id

	e.capital(t, kas, pb.CapitalDirection_CAPITAL_DIRECTION_IN, 50_000, moment(-5, 9, 0))
	_, err := e.svc.TransferFunds(e.ctx, connect.NewRequest(&pb.TransferFundsRequest{
		FromAccountId: kas, ToAccountId: bca, Amount: 30_000, OccurredOn: moment(-5, 10, 0)}))
	require.NoError(t, err)
	e.capital(t, bca, pb.CapitalDirection_CAPITAL_DIRECTION_OUT, 5_000, moment(-3, 0, 30))

	wh := e.defaultWarehouse(t)
	saleID := seedCompletedSale(t, e.db, e.ownerID, wh, 42_000)
	e.apply(t, events.TopicSaleCompleted, events.SaleCompleted{SaleID: saleID, WarehouseID: wh, PaymentSource: "CASH",
		AccountID: kas, Amount: 42_000, OccurredAt: moment(-2, 12, 0)})
	e.apply(t, events.TopicSaleRefunded, events.SaleRefunded{SaleID: saleID, WarehouseID: wh, PaymentSource: "CASH",
		AccountID: kas, Amount: 42_000, OccurredAt: moment(-1, 12, 0)})
	payID := seedSupplierPayment(t, e.db, e.ownerID, bca, 10_000)
	e.apply(t, events.TopicSupplierPaymentRecorded, events.SupplierPaymentRecorded{PaymentID: payID, WarehouseID: wh,
		AccountID: bca, Amount: 10_000, OccurredAt: moment(-1, 15, 0)})

	_, err = e.svc.ReconcileAccount(e.ctx, connect.NewRequest(&pb.ReconcileAccountRequest{
		AccountId: kas, ActualBalance: 119_000, Note: "one short"}))
	require.NoError(t, err)
	return ledger{kas: kas, bca: bca}
}

// requireBalances pins the row identity: closing = opening + money in − money out, and the kinds add up to the
// totals.
func requireBalances(t *testing.T, m *pb.FinanceAccountsMetric, msg string) {
	t.Helper()
	require.Equal(t, m.OpeningBalance+m.MoneyIn-m.MoneyOut, m.ClosingBalance, msg+": closing = opening + in − out")
	require.Equal(t, m.SalesIn+m.TransfersIn+m.CapitalIn+m.AdjustmentsIn+m.OpeningEntriesIn+m.IncomeIn+m.ExpensesIn,
		m.MoneyIn, msg+": in by kind")
	require.Equal(t, m.RefundsOut+m.SupplierPaymentsOut+m.TransfersOut+m.CapitalOut+m.AdjustmentsOut+m.IncomeOut+
		m.ExpensesOut, m.MoneyOut, msg+": out by kind")
}

func TestFinanceMetricData_RefusesWhatTheMetricDoesNotDeclare(t *testing.T) {
	t.Parallel()
	e := newAnalyticEnv(t)
	month := []*metricifacev1.FilterItem{dateRange(day(-30), day(0))}
	user := &metricifacev1.FilterItem{F: &metricifacev1.FilterItem_UserFilter{
		UserFilter: &metricifacev1.UserFilter{UserId: "11111111-1111-4111-8111-111111111111"}}}
	accounts := []string{accountsMetric}

	cases := map[string]*pb.MetricDataRequest{
		"a sale metric":         {GroupBy: metricifacev1.GroupType_GROUP_TYPE_SUMMARY, Filters: month, MetricIds: []string{"metrics/sales"}},
		"accounts by product":   {GroupBy: metricifacev1.GroupType_GROUP_TYPE_PRODUCT, Filters: month, MetricIds: accounts},
		"accounts by cashier":   {GroupBy: metricifacev1.GroupType_GROUP_TYPE_USER, Filters: month, MetricIds: accounts},
		"a cashier filter":      {GroupBy: metricifacev1.GroupType_GROUP_TYPE_SUMMARY, Filters: append(month, user), MetricIds: accounts},
		"no date range":         {GroupBy: metricifacev1.GroupType_GROUP_TYPE_SUMMARY, MetricIds: accounts},
		"an account key no id":  {GroupBy: metricifacev1.GroupType_GROUP_TYPE_ACCOUNT, Filters: month, Keys: idKeys(""), MetricIds: accounts},
		"a month keyed mid-way": {GroupBy: metricifacev1.GroupType_GROUP_TYPE_MONTHLY, Filters: month, Keys: dayKeys("2026-12-15"), MetricIds: accounts},
	}
	for name, req := range cases {
		_, err := e.an.MetricData(e.ctx, connect.NewRequest(req))
		require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err), name)
	}
}

func TestFinanceMetricData_AnEmptyLedgerIsAllZero(t *testing.T) {
	t.Parallel()
	e := newAnalyticEnv(t)
	require.True(t, proto0(e.summary(t, dateRange(day(-7), day(0)))))
	items := e.rows(t, metricifacev1.GroupType_GROUP_TYPE_DAILY, dayKeys(day(-1)), dateRange(day(-7), day(0)))
	require.Contains(t, items, day(-1), "an asked key with nothing is all zero, never missing")
	require.True(t, proto0(items[day(-1)]))
}

func proto0(m *pb.FinanceAccountsMetric) bool {
	return m.OpeningBalance == 0 && m.ClosingBalance == 0 && m.MoneyIn == 0 && m.MoneyOut == 0
}

func TestFinanceMetricData_HeadlineReadsTheWeek(t *testing.T) {
	t.Parallel()
	e := newAnalyticEnv(t)
	e.seedLedger(t)

	week := e.summary(t, dateRange(day(-7), day(0)))
	require.Equal(t, &pb.FinanceAccountsMetric{
		OpeningBalance:      100_000, // Kas, opened before the range
		MoneyIn:             122_000,
		MoneyOut:            88_000,
		ClosingBalance:      134_000, // Kas 119.000 + BCA 15.000
		SalesIn:             42_000,
		RefundsOut:          42_000,
		SupplierPaymentsOut: 10_000,
		TransfersIn:         30_000, // one transfer between two accounts in scope: both sides show
		TransfersOut:        30_000,
		CapitalIn:           50_000,
		CapitalOut:          5_000,
		AdjustmentsOut:      1_000,
	}, stripState(week))
	requireBalances(t, week, "week")

	// From before the accounts existed: their opening balances are money that came in, on the day each opened.
	all := e.summary(t, dateRange(day(-12), day(0)))
	require.Zero(t, all.OpeningBalance)
	require.Equal(t, int64(100_000), all.OpeningEntriesIn)
	require.Equal(t, int64(222_000), all.MoneyIn)
	require.Equal(t, int64(134_000), all.ClosingBalance)
	requireBalances(t, all, "from day −12")
}

// stripState drops the proto runtime state so two messages compare by their fields.
func stripState(m *pb.FinanceAccountsMetric) *pb.FinanceAccountsMetric {
	return &pb.FinanceAccountsMetric{
		OpeningBalance: m.OpeningBalance, MoneyIn: m.MoneyIn, MoneyOut: m.MoneyOut, ClosingBalance: m.ClosingBalance,
		SalesIn: m.SalesIn, RefundsOut: m.RefundsOut, SupplierPaymentsOut: m.SupplierPaymentsOut,
		TransfersIn: m.TransfersIn, TransfersOut: m.TransfersOut, CapitalIn: m.CapitalIn, CapitalOut: m.CapitalOut,
		AdjustmentsIn: m.AdjustmentsIn, AdjustmentsOut: m.AdjustmentsOut, OpeningEntriesIn: m.OpeningEntriesIn,
	}
}

func TestFinanceMetricData_AccountRowsAddUpToTheHeadline(t *testing.T) {
	t.Parallel()
	e := newAnalyticEnv(t)
	l := e.seedLedger(t)
	unknown := "22222222-2222-4222-8222-222222222222"
	week := dateRange(day(-7), day(0))

	items := e.rows(t, metricifacev1.GroupType_GROUP_TYPE_ACCOUNT, idKeys(l.kas, l.bca, unknown), week)
	require.Len(t, items, 3)
	require.Equal(t, int64(100_000), items[l.kas].OpeningBalance)
	require.Equal(t, int64(119_000), items[l.kas].ClosingBalance)
	require.Equal(t, int64(30_000), items[l.kas].TransfersOut)
	require.Zero(t, items[l.kas].TransfersIn)
	require.Equal(t, int64(15_000), items[l.bca].ClosingBalance)
	require.Equal(t, int64(30_000), items[l.bca].TransfersIn)
	require.True(t, proto0(items[unknown]), "an asked key with nothing is all zero")

	sum := &pb.FinanceAccountsMetric{}
	for id, m := range items {
		requireBalances(t, m, id)
		addTo(sum, m)
	}
	require.Equal(t, stripState(e.summary(t, week)), sum, "headline = Σ account rows, balances included")
}

func addTo(sum, m *pb.FinanceAccountsMetric) {
	sum.OpeningBalance += m.OpeningBalance
	sum.MoneyIn += m.MoneyIn
	sum.MoneyOut += m.MoneyOut
	sum.ClosingBalance += m.ClosingBalance
	sum.SalesIn += m.SalesIn
	sum.RefundsOut += m.RefundsOut
	sum.SupplierPaymentsOut += m.SupplierPaymentsOut
	sum.TransfersIn += m.TransfersIn
	sum.TransfersOut += m.TransfersOut
	sum.CapitalIn += m.CapitalIn
	sum.CapitalOut += m.CapitalOut
	sum.AdjustmentsIn += m.AdjustmentsIn
	sum.AdjustmentsOut += m.AdjustmentsOut
	sum.OpeningEntriesIn += m.OpeningEntriesIn
}

func TestFinanceMetricData_DaysChainTheirBalances(t *testing.T) {
	t.Parallel()
	e := newAnalyticEnv(t)
	e.seedLedger(t)
	week := dateRange(day(-7), day(0))
	var keys []string
	for n := -7; n <= 0; n++ {
		keys = append(keys, day(n))
	}

	items := e.rows(t, metricifacev1.GroupType_GROUP_TYPE_DAILY, dayKeys(keys...), week)
	head := e.summary(t, week)
	require.Equal(t, head.OpeningBalance, items[day(-7)].OpeningBalance, "the first day opens the range")
	require.Equal(t, head.ClosingBalance, items[day(0)].ClosingBalance, "today closes it")
	var in, out int64
	for i, k := range keys {
		m := items[k]
		requireBalances(t, m, k)
		if i > 0 {
			require.Equal(t, items[keys[i-1]].ClosingBalance, m.OpeningBalance, "%s opens where the day before closed", k)
		}
		in += m.MoneyIn
		out += m.MoneyOut
	}
	require.Equal(t, head.MoneyIn, in, "money moved adds up over the days")
	require.Equal(t, head.MoneyOut, out)

	require.Equal(t, int64(5_000), items[day(-3)].CapitalOut, "00:30 local belongs to its own day")
	require.Zero(t, items[day(-4)].MoneyOut)
	require.Equal(t, int64(80_000), items[day(-5)].MoneyIn)
	require.Equal(t, int64(1_000), items[day(0)].AdjustmentsOut)
}

func TestFinanceMetricData_APeriodIsCutToTheRange(t *testing.T) {
	t.Parallel()
	e := newAnalyticEnv(t)
	// The month two months back, wholly past whatever today is.
	month, err := metric.BucketKey(metricifacev1.GroupType_GROUP_TYPE_MONTHLY, day(-62))
	require.NoError(t, err)
	last, err := metric.BucketLastDay(metricifacev1.GroupType_GROUP_TYPE_MONTHLY, month)
	require.NoError(t, err)
	on := func(d string, hour int) int64 {
		t0, err := time.ParseInLocation(metric.DayLayout, d, time.Local)
		require.NoError(t, err)
		return t0.Add(time.Duration(hour) * time.Hour).Unix()
	}
	before, err := metric.AddDays(month, -1)
	require.NoError(t, err)
	tenth, err := metric.AddDays(month, 9)
	require.NoError(t, err)
	twentieth, err := metric.AddDays(month, 19)
	require.NoError(t, err)

	kas := e.create(t, &pb.CreateAccountRequest{Type: pb.AccountType_ACCOUNT_TYPE_CASH, Name: "Kas",
		OpeningBalance: 1_000, OpeningOn: on(before, 9)}).Id
	e.capital(t, kas, pb.CapitalDirection_CAPITAL_DIRECTION_IN, 100, on(month, 9))    // before the range
	e.capital(t, kas, pb.CapitalDirection_CAPITAL_DIRECTION_IN, 10, on(twentieth, 9)) // in it

	items := e.rows(t, metricifacev1.GroupType_GROUP_TYPE_MONTHLY, dayKeys(month), dateRange(tenth, last))
	require.Equal(t, &pb.FinanceAccountsMetric{OpeningBalance: 1_100, MoneyIn: 10, CapitalIn: 10, ClosingBalance: 1_110},
		stripState(items[month]), "the month reads from the range's first day, not its own")
}

func TestFinanceMetricData_NeverPastToday(t *testing.T) {
	t.Parallel()
	e := newAnalyticEnv(t)
	l := e.seedLedger(t)

	// A month that reaches past today closes on today's balance; a month that starts after today has no figures.
	this, err := metric.BucketKey(metricifacev1.GroupType_GROUP_TYPE_MONTHLY, day(0))
	require.NoError(t, err)
	lastDay, err := metric.BucketLastDay(metricifacev1.GroupType_GROUP_TYPE_MONTHLY, this)
	require.NoError(t, err)
	next, err := metric.AddDays(lastDay, 1)
	require.NoError(t, err)
	items := e.rows(t, metricifacev1.GroupType_GROUP_TYPE_MONTHLY, dayKeys(this, next), dateRange(this, next))
	require.Equal(t, int64(134_000), items[this].ClosingBalance)
	require.Equal(t, stripState(e.summary(t, dateRange(this, day(0)))), stripState(items[this]))
	require.True(t, proto0(items[next]), "a period starting after today is all zero")

	// A range wholly after today: the balances stand where today closes, and nothing moved.
	future := e.summary(t, dateRange(day(1), day(5)))
	require.Equal(t, int64(134_000), future.OpeningBalance)
	require.Equal(t, int64(134_000), future.ClosingBalance)
	require.Zero(t, future.MoneyIn+future.MoneyOut)

	// An entry dated after today (a clock gone wrong, a hand-edited row; posted as post() does, balance and all) is not
	// read: a balance is never read past today's close.
	require.NoError(t, e.db.Create(&model.FinancialAccountEntry{AccountID: l.kas, Seq: 999, Kind: "CAPITAL",
		Amount: 7, BalanceAfter: 119_007, OccurredAt: time.Unix(moment(1, 10, 0), 0)}).Error)
	require.NoError(t, e.db.Model(&model.FinancialAccount{}).Where("id = ?", l.kas).Update("balance", 119_007).Error)
	e.requireBalanced(t, l.kas)
	ahead := e.summary(t, dateRange(day(-7), day(5)))
	require.Equal(t, int64(134_000), ahead.ClosingBalance)
	require.Equal(t, int64(50_000), ahead.CapitalIn, "day −5's only")
	require.Equal(t, int64(134_000), e.summary(t, dateRange(day(2), day(5))).OpeningBalance)
}

func TestFinanceMetricData_TheAccountFilterNarrowsTheNumbersNotTheKeys(t *testing.T) {
	t.Parallel()
	e := newAnalyticEnv(t)
	l := e.seedLedger(t)
	week := dateRange(day(-7), day(0))

	bca := e.summary(t, week, accountFilter(l.bca))
	require.Zero(t, bca.OpeningBalance)
	require.Equal(t, int64(15_000), bca.ClosingBalance)
	require.Equal(t, int64(30_000), bca.TransfersIn)
	require.Zero(t, bca.TransfersOut, "the other side of the transfer is outside the filter")
	require.Zero(t, bca.SalesIn)

	items := e.rows(t, metricifacev1.GroupType_GROUP_TYPE_ACCOUNT, idKeys(l.kas, l.bca), week, accountFilter(l.bca))
	require.Len(t, items, 2)
	require.True(t, proto0(items[l.kas]), "an asked key outside the filter is all zero")
	require.Equal(t, int64(15_000), items[l.bca].ClosingBalance)
}

func TestFinanceMetricData_EveryAccountWhicheverWarehouseIsActive(t *testing.T) {
	t.Parallel()
	e := newAnalyticEnv(t)
	e.seedLedger(t)
	other := model.Warehouse{Code: "WH-2", Name: "Gudang Dua"}
	require.NoError(t, e.db.Create(&other).Error)
	ctx := servicetest.CtxInWarehouse(context.Background(), "OWNER", e.ownerID, other.ID)

	week := dateRange(day(-7), day(0))
	got := e.data(t, ctx, metricifacev1.GroupType_GROUP_TYPE_SUMMARY, nil, week).MetricDatas[0].GetFinanceAccountsSummary()
	require.Equal(t, stripState(e.summary(t, week)), stripState(got), "an account is the shop's, not a warehouse's")
}

func TestFinanceMetricData_AsOfIsTheOldestMoneyEventNotPostedYet(t *testing.T) {
	t.Parallel()
	e := newAnalyticEnv(t)
	kas := e.cash(t, "Kas", 0).Id
	wh := e.defaultWarehouse(t)
	saleID := seedCompletedSale(t, e.db, e.ownerID, wh, 7_000)
	id := enqueue(t, e.db, events.TopicSaleCompleted, events.SaleCompleted{SaleID: saleID, WarehouseID: wh,
		PaymentSource: "CASH", AccountID: kas, Amount: 7_000, OccurredAt: time.Now().Unix()})
	created := time.Now().Add(-2 * time.Hour).Truncate(time.Second)
	require.NoError(t, e.db.Model(&events.Outbox{}).Where("id = ?", id).Update("created_at", created).Error)

	week := dateRange(day(-7), day(0))
	pending := e.data(t, e.ctx, metricifacev1.GroupType_GROUP_TYPE_SUMMARY, nil, week)
	require.Equal(t, created.Unix(), pending.AsOfUnix, "the sale is not in the figures yet")
	require.Zero(t, pending.MetricDatas[0].GetFinanceAccountsSummary().GetSalesIn())

	_, err := e.reg.Apply(context.Background(), e.db, finance.SubscriberName, id)
	require.NoError(t, err)
	posted := e.data(t, e.ctx, metricifacev1.GroupType_GROUP_TYPE_SUMMARY, nil, week)
	require.InDelta(t, time.Now().Unix(), posted.AsOfUnix, 5, "nothing waiting: as of now")
	require.Equal(t, int64(7_000), posted.MetricDatas[0].GetFinanceAccountsSummary().GetSalesIn())
}
