package stock

import (
	"fmt"
	"sort"

	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	metricifacev1 "github.com/justmart/backend/gen/metric_iface/v1"
	"github.com/justmart/backend/internal/metric"
	"github.com/justmart/backend/internal/service/common"
)

// Ready stock is a POSITION: what is on hand (and on its way) at the close of one day, never a sum over the range.
//
//   - SUMMARY and PRODUCT read the position on the range's last day.
//   - A time group reads each period's position on its last day, or the range's last day when that comes first.
//   - Never later than today: a period or range reaching into the future reads today's position, and a period that
//     starts after today has none (all zero).
//
// The figures are folded in Go from the report rows up to the latest position day: one opening row per lot (or
// product) for everything up to the earliest position day, then the rows of each later day.

// positionDay is the day a key's position is read on: its period's (or the range's) last day, never after today.
// ok is false for a period that starts after today.
func positionDay(g metricifacev1.GroupType, key string, f metric.Filters, today string) (string, bool, error) {
	p := f.DateMax
	if metric.IsTimeGroup(g) {
		last, err := metric.BucketLastDay(g, key)
		if err != nil {
			return "", false, err
		}
		if last < p {
			p = last
		}
		if key > today {
			return "", false, nil
		}
	}
	if today < p {
		p = today
	}
	return p, true, nil
}

// lotRow is a stock_daily_reports row (or the opening sum of a lot) with its lot's cost and expiry.
type lotRow struct {
	Day       string
	BatchID   string
	ProductID string
	Qty       int64
	CostPrice int64
	Expiry    string
}

// ongoingRow is a stock_ongoing_daily_reports row (or a product's opening sum).
type ongoingRow struct {
	Day       string
	ProductID string
	Qty       int64
}

// readyScope narrows the rows: the active warehouse, the product filter, and (for a fill) the asked products.
type readyScope struct {
	warehouseID string
	productID   string   // FILTER_TYPE_PRODUCT, "" = every product
	products    []string // nil = every product
}

func (s readyScope) where(col string) (string, []any) {
	where := "r.warehouse_id = ?"
	args := []any{s.warehouseID}
	if s.productID != "" {
		where += " AND " + col + " = ?"
		args = append(args, s.productID)
	}
	if s.products != nil {
		where += " AND CAST(" + col + " AS TEXT) IN ?"
		args = append(args, s.products)
	}
	return where, args
}

// loadRows reads the lot and order rows the positions on days first..last need: everything up to first summed into one
// opening row per lot (product), dated first, then each later day's rows.
func loadRows(db *gorm.DB, s readyScope, first, last string) ([]lotRow, []ongoingRow, error) {
	dayArg := metric.DayArg(db)
	dayKey := common.DayKeyExpr(db, "r.day")
	lotCols := `CAST(r.batch_id AS TEXT) AS batch_id, CAST(r.product_id AS TEXT) AS product_id, b.cost_price AS cost_price,
	       ` + common.DayKeyExpr(db, "b.expiry_date") + ` AS expiry`
	where, args := s.where("r.product_id")

	var lots []lotRow
	if err := db.Raw(`SELECT ? AS day, `+lotCols+`, SUM(r.qty) AS qty
	  FROM stock_daily_reports r JOIN batches b ON b.id = r.batch_id
	 WHERE `+where+` AND r.day <= `+dayArg+`
	 GROUP BY r.batch_id, r.product_id, b.cost_price, b.expiry_date`,
		append(append([]any{first}, args...), first)...).Scan(&lots).Error; err != nil {
		return nil, nil, err
	}
	if last > first {
		var later []lotRow
		if err := db.Raw(`SELECT `+dayKey+` AS day, `+lotCols+`, r.qty AS qty
		  FROM stock_daily_reports r JOIN batches b ON b.id = r.batch_id
		 WHERE `+where+` AND r.day > `+dayArg+` AND r.day <= `+dayArg,
			append(args, first, last)...).Scan(&later).Error; err != nil {
			return nil, nil, err
		}
		lots = append(lots, later...)
	}

	var orders []ongoingRow
	if err := db.Raw(`SELECT ? AS day, CAST(r.product_id AS TEXT) AS product_id, SUM(r.qty) AS qty
	  FROM stock_ongoing_daily_reports r
	 WHERE `+where+` AND r.day <= `+dayArg+`
	 GROUP BY r.product_id`, append(append([]any{first}, args...), first)...).Scan(&orders).Error; err != nil {
		return nil, nil, err
	}
	if last > first {
		var later []ongoingRow
		if err := db.Raw(`SELECT `+dayKey+` AS day, CAST(r.product_id AS TEXT) AS product_id, r.qty AS qty
		  FROM stock_ongoing_daily_reports r
		 WHERE `+where+` AND r.day > `+dayArg+` AND r.day <= `+dayArg,
			append(args, first, last)...).Scan(&later).Error; err != nil {
			return nil, nil, err
		}
		orders = append(orders, later...)
	}
	return lots, orders, nil
}

// positions folds Ready stock on each of days (distinct, any order) per product (byProduct) or for the whole scope
// (key ""). The answer is keyed by day, then by product; a key with no lot on hand and nothing on order has no row.
func positions(db *gorm.DB, s readyScope, days []string, byProduct bool) (map[string]map[string]*inventoryifacev1.ReadyStockMetric, error) {
	out := make(map[string]map[string]*inventoryifacev1.ReadyStockMetric, len(days))
	if len(days) == 0 {
		return out, nil
	}
	sorted := append([]string(nil), days...)
	sort.Strings(sorted)
	lots, orders, err := loadRows(db, s, sorted[0], sorted[len(sorted)-1])
	if err != nil {
		return nil, err
	}
	sort.SliceStable(lots, func(i, j int) bool { return lots[i].Day < lots[j].Day })
	sort.SliceStable(orders, func(i, j int) bool { return orders[i].Day < orders[j].Day })

	type lot struct {
		productID string
		cost      int64
		expiry    string
		qty       int64
	}
	onHand := map[string]*lot{}
	onOrder := map[string]int64{}
	li, oi := 0, 0
	for _, p := range sorted {
		for ; li < len(lots) && lots[li].Day <= p; li++ {
			r := lots[li]
			l, ok := onHand[r.BatchID]
			if !ok {
				l = &lot{productID: r.ProductID, cost: r.CostPrice, expiry: r.Expiry}
				onHand[r.BatchID] = l
			}
			l.qty += r.Qty
		}
		for ; oi < len(orders) && orders[oi].Day <= p; oi++ {
			onOrder[orders[oi].ProductID] += orders[oi].Qty
		}
		windowEnd, err := metric.AddDays(p, expiringWindowDays)
		if err != nil {
			return nil, err
		}
		rows := map[string]*inventoryifacev1.ReadyStockMetric{}
		row := func(productID string) *inventoryifacev1.ReadyStockMetric {
			k := ""
			if byProduct {
				k = productID
			}
			m, ok := rows[k]
			if !ok {
				m = &inventoryifacev1.ReadyStockMetric{}
				rows[k] = m
			}
			return m
		}
		for _, l := range onHand {
			if l.qty == 0 {
				continue
			}
			m := row(l.productID)
			m.Units += l.qty
			m.Value += l.qty * l.cost
			if l.expiry >= p && l.expiry < windowEnd {
				m.ExpiringUnits += l.qty
				m.ExpiringValue += l.qty * l.cost
			}
		}
		for productID, q := range onOrder {
			if q != 0 {
				row(productID).Ongoing += q
			}
		}
		out[p] = rows
	}
	return out, nil
}

func scopeOf(warehouseID string, f metric.Filters) readyScope {
	s := readyScope{warehouseID: warehouseID}
	if f.Has(metricifacev1.FilterType_FILTER_TYPE_PRODUCT) {
		s.productID = f.ProductID
	}
	return s
}

// readySummary is the headline: the whole scope's position on the range's last day (today at the latest).
func readySummary(db *gorm.DB, warehouseID string, f metric.Filters) (proto.Message, error) {
	p, _, err := positionDay(metricifacev1.GroupType_GROUP_TYPE_SUMMARY, "", f, metric.Today())
	if err != nil {
		return nil, err
	}
	all, err := positions(db, scopeOf(warehouseID, f), []string{p}, false)
	if err != nil {
		return nil, err
	}
	if m, ok := all[p][""]; ok {
		return m, nil
	}
	return &inventoryifacev1.ReadyStockMetric{}, nil
}

// readyFill reads the asked keys; a key with nothing on hand or on order is left out (the caller zero-fills it).
func readyFill(db *gorm.DB, warehouseID string, g metricifacev1.GroupType, f metric.Filters, keys []string) (map[string]proto.Message, error) {
	out := map[string]proto.Message{}
	if len(keys) == 0 {
		return out, nil
	}
	s := scopeOf(warehouseID, f)
	today := metric.Today()
	if !metric.IsTimeGroup(g) {
		p, _, err := positionDay(g, "", f, today)
		if err != nil {
			return nil, err
		}
		s.products = keys
		all, err := positions(db, s, []string{p}, true)
		if err != nil {
			return nil, err
		}
		for k, m := range all[p] {
			out[k] = m
		}
		return out, nil
	}
	dayOf := map[string]string{}
	var days []string
	for _, k := range keys {
		p, ok, err := positionDay(g, k, f, today)
		if err != nil {
			return nil, err
		}
		if ok {
			dayOf[k] = p
			days = append(days, p)
		}
	}
	all, err := positions(db, s, dedupe(days), false)
	if err != nil {
		return nil, err
	}
	for k, p := range dayOf {
		if m, ok := all[p][""]; ok {
			out[k] = m
		}
	}
	return out, nil
}

// readySearch ranks one page of keys (limit + 1 read) by the sorted field's position; the key DESC breaks every tie.
// Only keys with something on hand or on order (positions has no row for any other).
func readySearch(db *gorm.DB, warehouseID string, q metric.SearchQuery) ([]string, error) {
	s := scopeOf(warehouseID, q.Filters)
	today := metric.Today()
	type ranked struct {
		key   string
		value int64
	}
	var list []ranked
	valueOf := func(m *inventoryifacev1.ReadyStockMetric) int64 { return m.ProtoReflect().Get(q.Field).Int() }
	if metric.IsTimeGroup(q.Group) {
		buckets, err := metric.Buckets(q.Group, q.Filters.DateMin, q.Filters.DateMax)
		if err != nil {
			return nil, err
		}
		dayOf := map[string]string{}
		var days []string
		for _, k := range buckets {
			p, ok, err := positionDay(q.Group, k, q.Filters, today)
			if err != nil {
				return nil, err
			}
			if ok {
				dayOf[k] = p
				days = append(days, p)
			}
		}
		all, err := positions(db, s, dedupe(days), false)
		if err != nil {
			return nil, err
		}
		for k, p := range dayOf {
			if m, ok := all[p][""]; ok {
				list = append(list, ranked{k, valueOf(m)})
			}
		}
	} else {
		p, _, err := positionDay(q.Group, "", q.Filters, today)
		if err != nil {
			return nil, err
		}
		all, err := positions(db, s, []string{p}, true)
		if err != nil {
			return nil, err
		}
		for k, m := range all[p] {
			list = append(list, ranked{k, valueOf(m)})
		}
	}
	sort.Slice(list, func(i, j int) bool {
		if list[i].value != list[j].value {
			if q.Asc {
				return list[i].value < list[j].value
			}
			return list[i].value > list[j].value
		}
		return list[i].key > list[j].key
	})
	var keys []string
	for i := q.Offset; i < len(list) && i < q.Offset+q.Limit+1; i++ {
		keys = append(keys, list[i].key)
	}
	return keys, nil
}

func dedupe(days []string) []string {
	seen := map[string]bool{}
	var out []string
	for _, d := range days {
		if !seen[d] {
			seen[d] = true
			out = append(out, d)
		}
	}
	return out
}

// readyMetricID is the one metric this service serves.
const readyMetricID = "metrics/stock/ready"

func checkServed(m *metric.Metric) error {
	if m.ID != readyMetricID {
		return fmt.Errorf("stock analytic: no report behind %s", m.ID)
	}
	return nil
}
