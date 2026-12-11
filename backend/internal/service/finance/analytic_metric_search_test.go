package finance_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
	metricifacev1 "github.com/justmart/backend/gen/metric_iface/v1"
)

func (e *analyticEnv) search(t *testing.T, group metricifacev1.GroupType, field string, asc bool, offset, limit int32,
	filters ...*metricifacev1.FilterItem) ([]string, bool) {
	t.Helper()
	dir := metricifacev1.SortType_SORT_TYPE_DESC
	if asc {
		dir = metricifacev1.SortType_SORT_TYPE_ASC
	}
	resp, err := e.an.MetricSearch(e.ctx, connect.NewRequest(&pb.MetricSearchRequest{
		GroupBy: group, Filters: filters,
		Sort: &metricifacev1.MetricSort{MetricId: accountsMetric, Field: field, SortType: dir},
		Page: &metricifacev1.PaginationFilter{Offset: offset, Limit: limit},
	}))
	require.NoError(t, err)
	if metricIsTime(group) {
		return resp.Msg.GetKeys().GetDays().GetDays(), resp.Msg.HasNext
	}
	return resp.Msg.GetKeys().GetIds().GetIds(), resp.Msg.HasNext
}

func metricIsTime(g metricifacev1.GroupType) bool {
	switch g {
	case metricifacev1.GroupType_GROUP_TYPE_DAILY, metricifacev1.GroupType_GROUP_TYPE_WEEKLY,
		metricifacev1.GroupType_GROUP_TYPE_MONTHLY, metricifacev1.GroupType_GROUP_TYPE_YEARLY:
		return true
	}
	return false
}

func TestFinanceMetricSearch_RefusesWhatTheMetricDoesNotDeclare(t *testing.T) {
	t.Parallel()
	e := newAnalyticEnv(t)
	month := []*metricifacev1.FilterItem{dateRange(day(-30), day(0))}
	page := &metricifacev1.PaginationFilter{Limit: 25}
	closing := &metricifacev1.MetricSort{MetricId: accountsMetric, Field: "closing_balance"}

	cases := map[string]*pb.MetricSearchRequest{
		"a sale metric": {GroupBy: metricifacev1.GroupType_GROUP_TYPE_DAILY, Filters: month, Page: page,
			Sort: &metricifacev1.MetricSort{MetricId: "metrics/sales", Field: "revenue"}},
		"a headline": {GroupBy: metricifacev1.GroupType_GROUP_TYPE_SUMMARY, Filters: month, Page: page, Sort: closing},
		"by product": {GroupBy: metricifacev1.GroupType_GROUP_TYPE_PRODUCT, Filters: month, Page: page, Sort: closing},
		"no such field": {GroupBy: metricifacev1.GroupType_GROUP_TYPE_ACCOUNT, Filters: month, Page: page,
			Sort: &metricifacev1.MetricSort{MetricId: accountsMetric, Field: "revenue"}},
		"no page":       {GroupBy: metricifacev1.GroupType_GROUP_TYPE_ACCOUNT, Filters: month, Sort: closing},
		"no date range": {GroupBy: metricifacev1.GroupType_GROUP_TYPE_ACCOUNT, Page: page, Sort: closing},
		"a year and a day": {GroupBy: metricifacev1.GroupType_GROUP_TYPE_ACCOUNT, Page: page, Sort: closing,
			Filters: []*metricifacev1.FilterItem{dateRange(day(-366), day(0))}},
	}
	for name, req := range cases {
		_, err := e.an.MetricSearch(e.ctx, connect.NewRequest(req))
		require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err), name)
	}
}

func TestFinanceMetricSearch_RanksAccountsKeyDescOnATie(t *testing.T) {
	t.Parallel()
	e := newAnalyticEnv(t)
	l := e.seedLedger(t)
	// A third account closing level with BCA, and a fourth with no balance and no movement: not a row.
	ovo := e.create(t, &pb.CreateAccountRequest{Type: pb.AccountType_ACCOUNT_TYPE_EWALLET, Name: "OVO",
		Provider: "OVO", AccountNumber: "0812", OpeningBalance: 15_000, OpeningOn: moment(-10, 9, 0)}).Id
	e.cash(t, "Laci kosong", 0)
	week := dateRange(day(-7), day(0))

	tied := []string{l.bca, ovo}
	if tied[0] < tied[1] {
		tied[0], tied[1] = tied[1], tied[0]
	}
	keys, more := e.search(t, metricifacev1.GroupType_GROUP_TYPE_ACCOUNT, "closing_balance", false, 0, 25, week)
	require.Equal(t, []string{l.kas, tied[0], tied[1]}, keys, "largest first, the key DESC breaks the tie")
	require.False(t, more)

	asc, _ := e.search(t, metricifacev1.GroupType_GROUP_TYPE_ACCOUNT, "closing_balance", true, 0, 25, week)
	require.Equal(t, []string{tied[0], tied[1], l.kas}, asc, "a tie keeps the key DESC either way")

	// Paged one at a time: limit + 1 says whether another page follows.
	first, more := e.search(t, metricifacev1.GroupType_GROUP_TYPE_ACCOUNT, "closing_balance", false, 0, 1, week)
	require.Equal(t, []string{l.kas}, first)
	require.True(t, more)
	last, more := e.search(t, metricifacev1.GroupType_GROUP_TYPE_ACCOUNT, "closing_balance", false, 2, 1, week)
	require.Equal(t, []string{tied[1]}, last)
	require.False(t, more)

	// The account filter decides which accounts are rows.
	only, _ := e.search(t, metricifacev1.GroupType_GROUP_TYPE_ACCOUNT, "closing_balance", false, 0, 25, week, accountFilter(l.bca))
	require.Equal(t, []string{l.bca}, only)
}

func TestFinanceMetricSearch_AnAccountWithOnlyMovementsIsARow(t *testing.T) {
	t.Parallel()
	e := newAnalyticEnv(t)
	// Money in and straight out again: it closes at zero, yet it moved in the range.
	kas := e.cash(t, "Kas", 0).Id
	e.capital(t, kas, pb.CapitalDirection_CAPITAL_DIRECTION_IN, 9_000, moment(-2, 9, 0))
	e.capital(t, kas, pb.CapitalDirection_CAPITAL_DIRECTION_OUT, 9_000, moment(-1, 9, 0))

	keys, _ := e.search(t, metricifacev1.GroupType_GROUP_TYPE_ACCOUNT, "money_out", false, 0, 25, dateRange(day(-7), day(0)))
	require.Equal(t, []string{kas}, keys)
	none, _ := e.search(t, metricifacev1.GroupType_GROUP_TYPE_ACCOUNT, "money_out", false, 0, 25, dateRange(day(-30), day(-20)))
	require.Empty(t, none, "nothing held and nothing moved in that range")
}

func TestFinanceMetricSearch_RanksPeriodsNeverPastToday(t *testing.T) {
	t.Parallel()
	e := newAnalyticEnv(t)
	e.seedLedger(t)

	keys, more := e.search(t, metricifacev1.GroupType_GROUP_TYPE_DAILY, "money_in", false, 0, 25, dateRange(day(-7), day(0)))
	require.Equal(t, []string{day(-5), day(-2), day(0), day(-1), day(-3), day(-4), day(-6), day(-7)}, keys,
		"80.000, then 42.000, then the quiet days (a balance is held every day), the key DESC")
	require.False(t, more)

	future, _ := e.search(t, metricifacev1.GroupType_GROUP_TYPE_DAILY, "closing_balance", false, 0, 25, dateRange(day(-1), day(3)))
	require.Equal(t, []string{day(-1), day(0)}, future, "days after today are not rows (135.000, then 134.000)")

	empty := newAnalyticEnv(t)
	none, _ := empty.search(t, metricifacev1.GroupType_GROUP_TYPE_MONTHLY, "closing_balance", false, 0, 25, dateRange(day(-60), day(0)))
	require.Empty(t, none, "an empty ledger has no periods to rank")
}
