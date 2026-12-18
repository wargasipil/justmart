package sale

import (
	"fmt"

	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"

	metricifacev1 "github.com/justmart/backend/gen/metric_iface/v1"
	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/metric"
)

// reportSource is where one sale metric's numbers live and how to read them: its report table, the column behind each
// id group and filter, the sum behind each field, and how a summed row becomes the metric's message.
type reportSource struct {
	table   string
	keyCols map[metricifacev1.GroupType]string
	filters map[metricifacev1.FilterType]string
	// sums is the SELECT list of every column the row scans, each summed over the rows of a key.
	sums string
	// sortBy maps a can_sort field to the expression that ranks by it.
	sortBy map[string]string
	// scan reads the rows of one query, keyed by its row_key column.
	scan func(db *gorm.DB) (map[string]proto.Message, error)
}

var salesSource = reportSource{
	table: "sale_daily_reports",
	keyCols: map[metricifacev1.GroupType]string{
		metricifacev1.GroupType_GROUP_TYPE_USER:     "r.user_id",
		metricifacev1.GroupType_GROUP_TYPE_CUSTOMER: "r.customer_id",
	},
	filters: map[metricifacev1.FilterType]string{
		metricifacev1.FilterType_FILTER_TYPE_USER:     "r.user_id",
		metricifacev1.FilterType_FILTER_TYPE_CUSTOMER: "r.customer_id",
	},
	sums: `COALESCE(SUM(r.revenue), 0) AS revenue, COALESCE(SUM(r.cogs), 0) AS cogs,
	       COALESCE(SUM(r.sales_count), 0) AS sales_count, COALESCE(SUM(r.service_fee), 0) AS service_fee,
	       COALESCE(SUM(r.discount), 0) AS discount, COALESCE(SUM(r.service_charge), 0) AS service_charge`,
	sortBy: map[string]string{
		"revenue":        "SUM(r.revenue)",
		"cogs":           "SUM(r.cogs)",
		"profit":         "SUM(r.revenue) - SUM(r.cogs)",
		"sales_count":    "SUM(r.sales_count)",
		"service_fee":    "SUM(r.service_fee)",
		"discount":       "SUM(r.discount)",
		"service_charge": "SUM(r.service_charge)",
	},
	scan: func(db *gorm.DB) (map[string]proto.Message, error) {
		var rows []struct {
			RowKey        string
			Revenue       int64
			Cogs          int64
			SalesCount    int64
			ServiceFee    int64
			Discount      int64
			ServiceCharge int64
		}
		if err := db.Scan(&rows).Error; err != nil {
			return nil, err
		}
		out := make(map[string]proto.Message, len(rows))
		for _, r := range rows {
			out[r.RowKey] = &posifacev1.SalesMetric{
				Revenue: r.Revenue, Cogs: r.Cogs, Profit: r.Revenue - r.Cogs,
				SalesCount: r.SalesCount, ServiceFee: r.ServiceFee, Discount: r.Discount, ServiceCharge: r.ServiceCharge,
			}
		}
		return out, nil
	},
}

var salesItemsSource = reportSource{
	table: "sale_item_daily_reports",
	keyCols: map[metricifacev1.GroupType]string{
		metricifacev1.GroupType_GROUP_TYPE_PRODUCT: "r.product_id",
		metricifacev1.GroupType_GROUP_TYPE_USER:    "r.user_id",
	},
	filters: map[metricifacev1.FilterType]string{
		metricifacev1.FilterType_FILTER_TYPE_PRODUCT: "r.product_id",
		metricifacev1.FilterType_FILTER_TYPE_USER:    "r.user_id",
	},
	sums: `COALESCE(SUM(r.item_revenue), 0) AS item_revenue, COALESCE(SUM(r.cogs), 0) AS cogs,
	       COALESCE(SUM(r.qty_sold), 0) AS qty_sold`,
	sortBy: map[string]string{
		"item_revenue": "SUM(r.item_revenue)",
		"cogs":         "SUM(r.cogs)",
		"gross_profit": "SUM(r.item_revenue) - SUM(r.cogs)",
		"qty_sold":     "SUM(r.qty_sold)",
	},
	scan: func(db *gorm.DB) (map[string]proto.Message, error) {
		var rows []struct {
			RowKey      string
			ItemRevenue int64
			Cogs        int64
			QtySold     int64
		}
		if err := db.Scan(&rows).Error; err != nil {
			return nil, err
		}
		out := make(map[string]proto.Message, len(rows))
		for _, r := range rows {
			out[r.RowKey] = &posifacev1.SalesItemsMetric{
				ItemRevenue: r.ItemRevenue, Cogs: r.Cogs, GrossProfit: r.ItemRevenue - r.Cogs, QtySold: r.QtySold,
			}
		}
		return out, nil
	},
}

// salesRefundsSource: the refunds of each cell, booked on the refund's day; keyed and filtered like Sales (the sale's
// cashier and customer).
var salesRefundsSource = reportSource{
	table: "sale_refund_daily_reports",
	keyCols: map[metricifacev1.GroupType]string{
		metricifacev1.GroupType_GROUP_TYPE_USER:     "r.user_id",
		metricifacev1.GroupType_GROUP_TYPE_CUSTOMER: "r.customer_id",
	},
	filters: map[metricifacev1.FilterType]string{
		metricifacev1.FilterType_FILTER_TYPE_USER:     "r.user_id",
		metricifacev1.FilterType_FILTER_TYPE_CUSTOMER: "r.customer_id",
	},
	sums: `COALESCE(SUM(r.refund_count), 0) AS refund_count, COALESCE(SUM(r.refund_amount), 0) AS refund_amount,
	       COALESCE(SUM(r.restocked_count), 0) AS restocked_count`,
	sortBy: map[string]string{
		"refund_count":    "SUM(r.refund_count)",
		"refund_amount":   "SUM(r.refund_amount)",
		"restocked_count": "SUM(r.restocked_count)",
	},
	scan: func(db *gorm.DB) (map[string]proto.Message, error) {
		var rows []struct {
			RowKey         string
			RefundCount    int64
			RefundAmount   int64
			RestockedCount int64
		}
		if err := db.Scan(&rows).Error; err != nil {
			return nil, err
		}
		out := make(map[string]proto.Message, len(rows))
		for _, r := range rows {
			out[r.RowKey] = &posifacev1.SalesRefundsMetric{
				RefundCount: r.RefundCount, RefundAmount: r.RefundAmount, RestockedCount: r.RestockedCount,
			}
		}
		return out, nil
	},
}

// sourceOf is the report behind a sale metric. Every metric the catalogue serves has one.
func sourceOf(m *metric.Metric) (reportSource, error) {
	switch m.ID {
	case "metrics/sales":
		return salesSource, nil
	case "metrics/sales/items":
		return salesItemsSource, nil
	case "metrics/sales/refunds":
		return salesRefundsSource, nil
	default:
		return reportSource{}, fmt.Errorf("sale analytic: no report behind %s", m.ID)
	}
}

// keyExpr is the SQL of a row's key under group g: a bucket's first day for a time group, an id column otherwise.
func (s reportSource) keyExpr(db *gorm.DB, g metricifacev1.GroupType) string {
	if metric.IsTimeGroup(g) {
		return metric.BucketExpr(db, g, "r.day")
	}
	return "CAST(" + s.keyCols[g] + " AS TEXT)"
}

// scope is the WHERE clause every read of the report shares: the active warehouse, the range, the filters.
func (s reportSource) scope(db *gorm.DB, warehouseID string, f metric.Filters) (string, []any) {
	day := metric.DayArg(db)
	where := "r.warehouse_id = ? AND r.day >= " + day + " AND r.day <= " + day
	args := []any{warehouseID, f.DateMin, f.DateMax}
	for t, col := range s.filters {
		if !f.Has(t) {
			continue
		}
		var v string
		switch t {
		case metricifacev1.FilterType_FILTER_TYPE_PRODUCT:
			v = f.ProductID
		case metricifacev1.FilterType_FILTER_TYPE_USER:
			v = f.UserID
		case metricifacev1.FilterType_FILTER_TYPE_CUSTOMER:
			v = f.CustomerID
		}
		where += " AND " + col + " = ?"
		args = append(args, v)
	}
	return where, args
}

// search ranks the keys of one page (limit + 1 read) by the sorted field; the key DESC breaks every tie.
func (s reportSource) search(db *gorm.DB, warehouseID string, q metric.SearchQuery) ([]string, error) {
	key := s.keyExpr(db, q.Group)
	where, args := s.scope(db, warehouseID, q.Filters)
	dir := "DESC"
	if q.Asc {
		dir = "ASC"
	}
	sortExpr, ok := s.sortBy[string(q.Field.Name())]
	if !ok {
		return nil, fmt.Errorf("sale analytic: %s.%s has no ranking", s.table, q.Field.Name())
	}
	var keys []string
	err := db.Raw(`SELECT `+key+` AS row_key FROM `+s.table+` r WHERE `+where+`
	 GROUP BY `+key+` ORDER BY `+sortExpr+` `+dir+`, `+key+` DESC LIMIT ? OFFSET ?`,
		append(args, q.Limit+1, q.Offset)...).Scan(&keys).Error
	return keys, err
}

// summary reads the headline: the metric over the whole filtered scope.
func (s reportSource) summary(db *gorm.DB, warehouseID string, f metric.Filters) (proto.Message, error) {
	where, args := s.scope(db, warehouseID, f)
	rows, err := s.scan(db.Raw(`SELECT '' AS row_key, `+s.sums+` FROM `+s.table+` r WHERE `+where, args...))
	if err != nil {
		return nil, err
	}
	return rows[""], nil
}

// fill reads the asked keys; a key with nothing in the scope is left out (the caller zero-fills it).
func (s reportSource) fill(db *gorm.DB, warehouseID string, q metric.DataQuery, keys []string) (map[string]proto.Message, error) {
	if len(keys) == 0 {
		return map[string]proto.Message{}, nil
	}
	key := s.keyExpr(db, q.Group)
	where, args := s.scope(db, warehouseID, q.Filters)
	return s.scan(db.Raw(`SELECT `+key+` AS row_key, `+s.sums+` FROM `+s.table+` r WHERE `+where+` AND `+key+` IN ?
	 GROUP BY `+key, append(args, keys)...))
}
