package metric

import (
	"fmt"
	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	"time"

	"github.com/google/uuid"
	"google.golang.org/protobuf/reflect/protoreflect"

	metricifacev1 "github.com/justmart/backend/gen/metric_iface/v1"
)

// MaxPage is the most rows one search or fill may carry.
const MaxPage = 200

// Filters is a request's filters, checked against every metric it reads.
type Filters struct {
	// DateMin and DateMax are local calendar days (YYYY-MM-DD), both inclusive. Always set: every metric requires them.
	DateMin, DateMax string
	// From is local midnight of DateMin; To is local midnight of the day after DateMax (exclusive), for timestamp
	// columns.
	From, To time.Time

	ProductID  string
	UserID     string
	CustomerID string
	AccountIDs []string

	set map[metricifacev1.FilterType]bool
}

// Has reports whether the request carried filter type t.
func (f Filters) Has(t metricifacev1.FilterType) bool { return f.set[t] }

// SearchQuery is a MetricSearch request that fits its metric.
type SearchQuery struct {
	Metric  *Metric
	Field   protoreflect.FieldDescriptor // the sorted field, can_sort
	Asc     bool                         // unspecified reads as DESC
	Group   metricifacev1.GroupType      // never SUMMARY
	Filters Filters
	Offset  int
	Limit   int // 1..MaxPage
}

// DataQuery is a MetricData request that fits every metric it asks for.
type DataQuery struct {
	Metrics []*Metric // in the asked order
	Group   metricifacev1.GroupType
	Filters Filters
	IDs     []string // an id group's keys, in the asked order ("" only under CUSTOMER)
	Days    []string // a time group's keys, each a period's first day, in the asked order
}

// ParseSearch checks a MetricSearch request against the catalogue. Every mismatch is InvalidArgument.
func (c *Catalog) ParseSearch(
	group metricifacev1.GroupType,
	filters []*metricifacev1.FilterItem,
	sort *metricifacev1.MetricSort,
	page *metricifacev1.PaginationFilter,
) (SearchQuery, error) {
	if sort == nil {
		return SearchQuery{}, invalid("a search needs a sort")
	}
	m, err := c.ByID(sort.GetMetricId())
	if err != nil {
		return SearchQuery{}, err
	}
	field := m.Desc.Fields().ByName(protoreflect.Name(sort.GetField()))
	if field == nil {
		return SearchQuery{}, invalid("%s has no field %q", m.ID, sort.GetField())
	}
	if !sortOptionOf(field).GetCanSort() {
		return SearchQuery{}, invalid("%s.%s cannot be sorted by", m.ID, field.Name())
	}
	asc := false
	switch sort.GetSortType() {
	case metricifacev1.SortType_SORT_TYPE_UNSPECIFIED, metricifacev1.SortType_SORT_TYPE_DESC:
	case metricifacev1.SortType_SORT_TYPE_ASC:
		asc = true
	default:
		return SearchQuery{}, invalid("unknown sort type %d", sort.GetSortType())
	}

	if group == metricifacev1.GroupType_GROUP_TYPE_SUMMARY {
		return SearchQuery{}, invalid("a headline (GROUP_TYPE_SUMMARY) is read, never searched")
	}
	if err := checkGroup(group, m); err != nil {
		return SearchQuery{}, err
	}

	f, err := parseFilters(filters, []*Metric{m})
	if err != nil {
		return SearchQuery{}, err
	}

	if page == nil {
		return SearchQuery{}, invalid("a search needs a page")
	}
	if page.GetLimit() < 1 || page.GetLimit() > MaxPage {
		return SearchQuery{}, invalid("page limit %d is outside 1..%d", page.GetLimit(), MaxPage)
	}
	if page.GetOffset() < 0 {
		return SearchQuery{}, invalid("page offset %d is negative", page.GetOffset())
	}

	return SearchQuery{
		Metric: m, Field: field, Asc: asc, Group: group, Filters: f,
		Offset: int(page.GetOffset()), Limit: int(page.GetLimit()),
	}, nil
}

// ParseData checks a MetricData request against the catalogue. Every mismatch is InvalidArgument.
func (c *Catalog) ParseData(
	group metricifacev1.GroupType,
	filters []*metricifacev1.FilterItem,
	keys *metricifacev1.MetricKeys,
	metricIDs []string,
) (DataQuery, error) {
	if len(metricIDs) == 0 {
		return DataQuery{}, invalid("ask for at least one metric")
	}
	metrics := make([]*Metric, 0, len(metricIDs))
	seen := map[string]bool{}
	for _, id := range metricIDs {
		if seen[id] {
			return DataQuery{}, invalid("metric %q is asked twice", id)
		}
		seen[id] = true
		m, err := c.ByID(id)
		if err != nil {
			return DataQuery{}, err
		}
		metrics = append(metrics, m)
	}

	for _, m := range metrics {
		if err := checkGroup(group, m); err != nil {
			return DataQuery{}, err
		}
	}

	f, err := parseFilters(filters, metrics)
	if err != nil {
		return DataQuery{}, err
	}

	q := DataQuery{Metrics: metrics, Group: group, Filters: f}
	switch {
	case group == metricifacev1.GroupType_GROUP_TYPE_SUMMARY:
		if keys.GetK() != nil {
			return DataQuery{}, invalid("a headline (GROUP_TYPE_SUMMARY) takes no keys")
		}
	case IsTimeGroup(group):
		if keys.GetIds() != nil {
			return DataQuery{}, invalid("%s rows are keyed by days, not ids", group)
		}
		days := keys.GetDays().GetDays()
		if err := checkKeyCount(days); err != nil {
			return DataQuery{}, err
		}
		for _, day := range days {
			start, err := BucketKey(group, day)
			if err != nil {
				return DataQuery{}, invalid("key %q: %v", day, err)
			}
			if start != day {
				return DataQuery{}, invalid("key %q is not the first day of a %s period (%s is)", day, group, start)
			}
		}
		q.Days = days
	default:
		if keys.GetDays() != nil {
			return DataQuery{}, invalid("%s rows are keyed by ids, not days", group)
		}
		ids := keys.GetIds().GetIds()
		if err := checkKeyCount(ids); err != nil {
			return DataQuery{}, err
		}
		for _, id := range ids {
			if id == "" && group == metricifacev1.GroupType_GROUP_TYPE_CUSTOMER {
				continue // the walk-in row
			}
			if err := checkID(id); err != nil {
				return DataQuery{}, invalid("key: %v", err)
			}
		}
		q.IDs = ids
	}
	return q, nil
}

func checkGroup(group metricifacev1.GroupType, m *Metric) error {
	if group == metricifacev1.GroupType_GROUP_TYPE_UNSPECIFIED {
		return invalid("pick a group")
	}
	if !m.SupportsGroup(group) {
		return invalid("%s cannot be grouped by %s", m.ID, group)
	}
	return nil
}

func checkKeyCount(keys []string) error {
	if len(keys) > MaxPage {
		return invalid("%d keys asked; at most %d", len(keys), MaxPage)
	}
	seen := map[string]bool{}
	for _, k := range keys {
		if seen[k] {
			return invalid("key %q is asked twice", k)
		}
		seen[k] = true
	}
	return nil
}

func checkID(id string) error {
	if _, err := uuid.Parse(id); err != nil || len(id) != 36 {
		return fmt.Errorf("%q is not an id", id)
	}
	return nil
}

// parseFilters checks the filters against every metric: at most one of each type, each supported by every metric,
// every metric's required filters present.
func parseFilters(items []*metricifacev1.FilterItem, metrics []*Metric) (Filters, error) {
	f := Filters{set: map[metricifacev1.FilterType]bool{}}
	for _, item := range items {
		t, err := filterTypeOf(item)
		if err != nil {
			return Filters{}, err
		}
		if f.set[t] {
			return Filters{}, invalid("%s is given twice", t)
		}
		f.set[t] = true
		for _, m := range metrics {
			if !m.SupportsFilter(t) {
				return Filters{}, invalid("%s cannot be filtered by %s", m.ID, t)
			}
		}

		switch v := item.GetF().(type) {
		case *metricifacev1.FilterItem_DateRangeFilter:
			if err := f.setRange(v.DateRangeFilter); err != nil {
				return Filters{}, err
			}
		case *metricifacev1.FilterItem_ProductFilter:
			if err := checkID(v.ProductFilter.GetProductId()); err != nil {
				return Filters{}, invalid("product filter: %v", err)
			}
			f.ProductID = v.ProductFilter.GetProductId()
		case *metricifacev1.FilterItem_UserFilter:
			if err := checkID(v.UserFilter.GetUserId()); err != nil {
				return Filters{}, invalid("user filter: %v", err)
			}
			f.UserID = v.UserFilter.GetUserId()
		case *metricifacev1.FilterItem_CustomerFilter:
			if err := checkID(v.CustomerFilter.GetCustomerId()); err != nil {
				return Filters{}, invalid("customer filter: %v", err)
			}
			f.CustomerID = v.CustomerFilter.GetCustomerId()
		case *metricifacev1.FilterItem_AccountFilter:
			ids := v.AccountFilter.GetAccountIds()
			if len(ids) == 0 {
				return Filters{}, invalid("account filter: name at least one account")
			}
			if err := checkKeyCount(ids); err != nil {
				return Filters{}, err
			}
			for _, id := range ids {
				if err := checkID(id); err != nil {
					return Filters{}, invalid("account filter: %v", err)
				}
			}
			f.AccountIDs = ids
		}
	}

	for _, m := range metrics {
		for _, r := range m.Option.GetRequiredFilters() {
			if !f.set[r] {
				return Filters{}, invalid("%s needs %s", m.ID, r)
			}
		}
	}
	return f, nil
}

func filterTypeOf(item *metricifacev1.FilterItem) (metricifacev1.FilterType, error) {
	switch item.GetF().(type) {
	case *metricifacev1.FilterItem_DateRangeFilter:
		return metricifacev1.FilterType_FILTER_TYPE_DATE_RANGE, nil
	case *metricifacev1.FilterItem_ProductFilter:
		return metricifacev1.FilterType_FILTER_TYPE_PRODUCT, nil
	case *metricifacev1.FilterItem_UserFilter:
		return metricifacev1.FilterType_FILTER_TYPE_USER, nil
	case *metricifacev1.FilterItem_CustomerFilter:
		return metricifacev1.FilterType_FILTER_TYPE_CUSTOMER, nil
	case *metricifacev1.FilterItem_AccountFilter:
		return metricifacev1.FilterType_FILTER_TYPE_ACCOUNT, nil
	default:
		return metricifacev1.FilterType_FILTER_TYPE_UNSPECIFIED, invalid("a filter names no type")
	}
}

func (f *Filters) setRange(r *metricifacev1.DateRangeFilter) error {
	from, err := parseDay(r.GetDateMin())
	if err != nil {
		return invalidField(&errorifacev1.InvalidFieldErr{Field: "date_min", Rule: "date", Value: r.GetDateMin()}, "date_min: %v", err)
	}
	to, err := parseDay(r.GetDateMax())
	if err != nil {
		return invalidField(&errorifacev1.InvalidFieldErr{Field: "date_max", Rule: "date", Value: r.GetDateMax()}, "date_max: %v", err)
	}
	if to.Before(from) {
		return invalidField(&errorifacev1.InvalidFieldErr{Field: "date_max", Rule: "not_before_start", Value: r.GetDateMax()}, "the range ends (%s) before it starts (%s)", r.GetDateMax(), r.GetDateMin())
	}
	if days := int(to.Sub(from).Hours()/24) + 1; days > MaxRangeDays {
		return invalidField(&errorifacev1.InvalidFieldErr{Field: "period", Rule: "max_days", Max: MaxRangeDays}, "%s to %s is %d days; a metric reads at most %d", r.GetDateMin(), r.GetDateMax(), days, MaxRangeDays)
	}
	f.DateMin, f.DateMax = r.GetDateMin(), r.GetDateMax()
	f.From = time.Date(from.Year(), from.Month(), from.Day(), 0, 0, 0, 0, time.Local)
	f.To = time.Date(to.Year(), to.Month(), to.Day()+1, 0, 0, 0, 0, time.Local)
	return nil
}

// TrimPage cuts a search's limit+1 read to the page and says whether another page follows.
func TrimPage(keys []string, limit int) ([]string, bool) {
	if len(keys) > limit {
		return keys[:limit], true
	}
	return keys, false
}

// KeysOf wraps a page of keys for group g: days for a time group, ids otherwise.
func KeysOf(g metricifacev1.GroupType, keys []string) *metricifacev1.MetricKeys {
	if IsTimeGroup(g) {
		return &metricifacev1.MetricKeys{K: &metricifacev1.MetricKeys_Days{Days: &metricifacev1.DayList{Days: keys}}}
	}
	return &metricifacev1.MetricKeys{K: &metricifacev1.MetricKeys_Ids{Ids: &metricifacev1.IDList{Ids: keys}}}
}
