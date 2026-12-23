package metric

import (
	"fmt"
	"github.com/justmart/backend/internal/errs"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"google.golang.org/protobuf/types/descriptorpb"

	metricifacev1 "github.com/justmart/backend/gen/metric_iface/v1"
	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

const (
	cashier  = "11111111-1111-4111-8111-111111111111"
	customer = "22222222-2222-4222-8222-222222222222"
	product  = "33333333-3333-4333-8333-333333333333"
)

var saleCatalog = MustCatalog((&posifacev1.MetricData{}).ProtoReflect().Descriptor())

func dateRange(min, max string) *metricifacev1.FilterItem {
	return &metricifacev1.FilterItem{F: &metricifacev1.FilterItem_DateRangeFilter{
		DateRangeFilter: &metricifacev1.DateRangeFilter{DateMin: min, DateMax: max}}}
}

func userFilter(id string) *metricifacev1.FilterItem {
	return &metricifacev1.FilterItem{F: &metricifacev1.FilterItem_UserFilter{UserFilter: &metricifacev1.UserFilter{UserId: id}}}
}

func customerFilter(id string) *metricifacev1.FilterItem {
	return &metricifacev1.FilterItem{F: &metricifacev1.FilterItem_CustomerFilter{
		CustomerFilter: &metricifacev1.CustomerFilter{CustomerId: id}}}
}

func productFilter(id string) *metricifacev1.FilterItem {
	return &metricifacev1.FilterItem{F: &metricifacev1.FilterItem_ProductFilter{
		ProductFilter: &metricifacev1.ProductFilter{ProductId: id}}}
}

func sortBy(id, field string, st metricifacev1.SortType) *metricifacev1.MetricSort {
	return &metricifacev1.MetricSort{MetricId: id, Field: field, SortType: st}
}

func page(offset, limit int32) *metricifacev1.PaginationFilter {
	return &metricifacev1.PaginationFilter{Offset: offset, Limit: limit}
}

func ids(keys ...string) *metricifacev1.MetricKeys { return KeysOf(userG, keys) }
func days(keys ...string) *metricifacev1.MetricKeys {
	return KeysOf(dailyG, keys)
}

func requireInvalid(t *testing.T, err error, want string) {
	t.Helper()
	require.Error(t, err)
	require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err), err.Error())
	require.Contains(t, err.Error(), want)
}

func TestParseSearch_ReadsAFittingRequest(t *testing.T) {
	t.Parallel()
	q, err := saleCatalog.ParseSearch(userG,
		[]*metricifacev1.FilterItem{dateRange("2026-12-01", "2026-12-31"), customerFilter(customer)},
		sortBy("metrics/sales", "revenue", metricifacev1.SortType_SORT_TYPE_ASC), page(25, 25))
	require.NoError(t, err)
	require.Equal(t, "metrics/sales", q.Metric.ID)
	require.Equal(t, "revenue", string(q.Field.Name()))
	require.True(t, q.Asc)
	require.Equal(t, userG, q.Group)
	require.Equal(t, 25, q.Offset)
	require.Equal(t, 25, q.Limit)
	require.Equal(t, "2026-12-01", q.Filters.DateMin)
	require.Equal(t, "2026-12-31", q.Filters.DateMax)
	require.Equal(t, time.Date(2026, 12, 1, 0, 0, 0, 0, time.Local), q.Filters.From)
	require.Equal(t, time.Date(2027, 1, 1, 0, 0, 0, 0, time.Local), q.Filters.To, "the day after date_max, exclusive")
	require.Equal(t, customer, q.Filters.CustomerID)
	require.True(t, q.Filters.Has(metricifacev1.FilterType_FILTER_TYPE_CUSTOMER))
	require.False(t, q.Filters.Has(userF))

	q, err = saleCatalog.ParseSearch(dailyG, []*metricifacev1.FilterItem{dateRange("2026-12-01", "2026-12-01")},
		sortBy("metrics/sales", "profit", metricifacev1.SortType_SORT_TYPE_UNSPECIFIED), page(0, 200))
	require.NoError(t, err)
	require.False(t, q.Asc, "an unspecified sort reads as DESC")
}

func TestParseSearch_RefusesWhatTheMetricDoesNotDeclare(t *testing.T) {
	t.Parallel()
	month := []*metricifacev1.FilterItem{dateRange("2026-12-01", "2026-12-31")}
	revenue := sortBy("metrics/sales", "revenue", metricifacev1.SortType_SORT_TYPE_DESC)
	cases := []struct {
		name    string
		group   metricifacev1.GroupType
		filters []*metricifacev1.FilterItem
		sort    *metricifacev1.MetricSort
		page    *metricifacev1.PaginationFilter
		want    string
	}{
		{"no sort", userG, month, nil, page(0, 25), "needs a sort"},
		{"a metric another service serves", userG, month, sortBy("metrics/stock/ready", "units", 0), page(0, 25), "serves no metric"},
		{"a field the metric lacks", userG, month, sortBy("metrics/sales", "margin", 0), page(0, 25), "has no field"},
		{"a sort type out of range", userG, month, sortBy("metrics/sales", "revenue", 9), page(0, 25), "unknown sort type"},
		{"the headline", summaryG, month, revenue, page(0, 25), "never searched"},
		{"no group", metricifacev1.GroupType_GROUP_TYPE_UNSPECIFIED, month, revenue, page(0, 25), "pick a group"},
		{"a group the metric lacks", metricifacev1.GroupType_GROUP_TYPE_PRODUCT, month, revenue, page(0, 25), "cannot be grouped by"},
		{"no date range", userG, nil, revenue, page(0, 25), "needs FILTER_TYPE_DATE_RANGE"},
		{"a filter the metric lacks", userG, append(month, productFilter(product)), revenue, page(0, 25), "cannot be filtered by"},
		{"a filter twice", userG, append(month, userFilter(cashier), userFilter(cashier)), revenue, page(0, 25), "given twice"},
		{"an empty filter", userG, append(month, &metricifacev1.FilterItem{}), revenue, page(0, 25), "names no type"},
		{"a bad id", userG, append(month, userFilter("cashier-1")), revenue, page(0, 25), "not an id"},
		{"no page", userG, month, revenue, nil, "needs a page"},
		{"a zero limit", userG, month, revenue, page(0, 0), "outside 1..200"},
		{"too big a page", userG, month, revenue, page(0, 201), "outside 1..200"},
		{"a negative offset", userG, month, revenue, page(-1, 25), "negative"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			_, err := saleCatalog.ParseSearch(tc.group, tc.filters, tc.sort, tc.page)
			requireInvalid(t, err, tc.want)
		})
	}
}

func TestParseSearch_RefusesAFieldWithoutCanSort(t *testing.T) {
	t.Parallel()
	c, err := catalogOf(t, wellFormed()...) // sales_count carries no can_sort
	require.NoError(t, err)
	_, err = c.ParseSearch(userG, []*metricifacev1.FilterItem{dateRange("2026-12-01", "2026-12-31")},
		sortBy("metrics/sales", "sales_count", 0), page(0, 25))
	requireInvalid(t, err, "cannot be sorted by")
	_ = descriptorpb.FieldDescriptorProto_TYPE_INT64
}

func TestParseFilters_DateRange(t *testing.T) {
	t.Parallel()
	revenue := sortBy("metrics/sales", "revenue", 0)
	search := func(min, max string) error {
		_, err := saleCatalog.ParseSearch(dailyG, []*metricifacev1.FilterItem{dateRange(min, max)}, revenue, page(0, 25))
		return err
	}
	require.NoError(t, search("2024-01-01", "2024-12-31"), "a leap year is 366 days and fits")
	requireInvalid(t, search("2025-01-01", "2026-01-02"), "at most 366")
	// Typed (card E5): the screen reads the field and the limit, never the English reason.
	long := search("2025-01-01", "2026-01-02")
	require.Equal(t, TokenBadRequest, errs.Token(long))
	require.Equal(t, "period", errs.CommonOf(long).GetInvalidField().GetField())
	require.EqualValues(t, MaxRangeDays, errs.CommonOf(long).GetInvalidField().GetMax())
	require.Equal(t, "not_before_start", errs.CommonOf(search("2026-12-31", "2026-12-01")).GetInvalidField().GetRule())
	requireInvalid(t, search("2026-12-31", "2026-12-01"), "ends (2026-12-01) before it starts")
	requireInvalid(t, search("2026-2-01", "2026-12-01"), "not a day")
	requireInvalid(t, search("2026-02-30", "2026-03-01"), "not a day")
	requireInvalid(t, search("2026-12-01", ""), "date_max")
}

func TestParseData_ReadsAFittingRequest(t *testing.T) {
	t.Parallel()
	month := []*metricifacev1.FilterItem{dateRange("2026-12-01", "2026-12-31"), userFilter(cashier)}

	q, err := saleCatalog.ParseData(summaryG, month, nil, []string{"metrics/sales/items", "metrics/sales"})
	require.NoError(t, err)
	require.Equal(t, "metrics/sales/items", q.Metrics[0].ID, "the asked order is kept")
	require.Equal(t, "metrics/sales", q.Metrics[1].ID)
	require.Equal(t, cashier, q.Filters.UserID)

	q, err = saleCatalog.ParseData(userG, month, ids(cashier), []string{"metrics/sales"})
	require.NoError(t, err)
	require.Equal(t, []string{cashier}, q.IDs)

	q, err = saleCatalog.ParseData(metricifacev1.GroupType_GROUP_TYPE_CUSTOMER, month[:1],
		KeysOf(metricifacev1.GroupType_GROUP_TYPE_CUSTOMER, []string{customer, ""}), []string{"metrics/sales"})
	require.NoError(t, err, "the walk-in row is keyed \"\" under CUSTOMER")
	require.Equal(t, []string{customer, ""}, q.IDs)

	q, err = saleCatalog.ParseData(metricifacev1.GroupType_GROUP_TYPE_WEEKLY, month,
		KeysOf(metricifacev1.GroupType_GROUP_TYPE_WEEKLY, []string{"2026-11-30", "2026-12-07"}), []string{"metrics/sales"})
	require.NoError(t, err, "a week cut by the range is keyed by its Monday, before date_min")
	require.Equal(t, []string{"2026-11-30", "2026-12-07"}, q.Days)

	q, err = saleCatalog.ParseData(userG, month, nil, []string{"metrics/sales"})
	require.NoError(t, err, "no keys is an empty page")
	require.Empty(t, q.IDs)
}

func TestParseData_RefusesWhatTheMetricsDoNotDeclare(t *testing.T) {
	t.Parallel()
	month := []*metricifacev1.FilterItem{dateRange("2026-12-01", "2026-12-31")}
	many := make([]string, MaxPage+1)
	for i := range many {
		many[i] = fmt.Sprintf("%08d-0000-4000-8000-000000000000", i)
	}
	weekly := metricifacev1.GroupType_GROUP_TYPE_WEEKLY
	cases := []struct {
		name    string
		group   metricifacev1.GroupType
		filters []*metricifacev1.FilterItem
		keys    *metricifacev1.MetricKeys
		metrics []string
		want    string
	}{
		{"no metric", userG, month, nil, nil, "at least one metric"},
		{"a metric twice", userG, month, nil, []string{"metrics/sales", "metrics/sales"}, "asked twice"},
		{"an unknown metric", userG, month, nil, []string{"metrics/sales", "metrics/nope"}, "serves no metric"},
		{"a group one metric lacks", metricifacev1.GroupType_GROUP_TYPE_CUSTOMER, month, nil,
			[]string{"metrics/sales", "metrics/sales/items"}, "metrics/sales/items cannot be grouped by"},
		{"a filter one metric lacks", summaryG, append(month, customerFilter(customer)), nil,
			[]string{"metrics/sales", "metrics/sales/items"}, "metrics/sales/items cannot be filtered by"},
		{"no date range", summaryG, nil, nil, []string{"metrics/sales"}, "needs FILTER_TYPE_DATE_RANGE"},
		{"keys on the headline", summaryG, month, ids(cashier), []string{"metrics/sales"}, "takes no keys"},
		{"ids on a time group", dailyG, month, ids(cashier), []string{"metrics/sales"}, "keyed by days"},
		{"days on an id group", userG, month, days("2026-12-01"), []string{"metrics/sales"}, "keyed by ids"},
		{"a day that does not start its week", weekly, month,
			KeysOf(weekly, []string{"2026-12-02"}), []string{"metrics/sales"}, "(2026-11-30 is)"},
		{"a bad day", dailyG, month, days("2026-13-01"), []string{"metrics/sales"}, "not a day"},
		{"the empty key outside CUSTOMER", userG, month, ids(""), []string{"metrics/sales"}, "not an id"},
		{"a bad id", userG, month, ids("u1"), []string{"metrics/sales"}, "not an id"},
		{"a key twice", userG, month, ids(cashier, cashier), []string{"metrics/sales"}, "asked twice"},
		{"more than a page", userG, month, ids(many...), []string{"metrics/sales"}, "at most 200"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			_, err := saleCatalog.ParseData(tc.group, tc.filters, tc.keys, tc.metrics)
			requireInvalid(t, err, tc.want)
		})
	}
}

func TestTrimPageAndKeysOf(t *testing.T) {
	t.Parallel()
	got, next := TrimPage([]string{"a", "b", "c"}, 2)
	require.Equal(t, []string{"a", "b"}, got)
	require.True(t, next)
	got, next = TrimPage([]string{"a", "b"}, 2)
	require.Equal(t, []string{"a", "b"}, got)
	require.False(t, next)

	require.Equal(t, []string{"2026-12-01"}, KeysOf(dailyG, []string{"2026-12-01"}).GetDays().GetDays())
	require.Equal(t, []string{cashier}, KeysOf(userG, []string{cashier}).GetIds().GetIds())
}
