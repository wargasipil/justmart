package stock_test

import (
	"context"
	"fmt"
	"sort"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	metricifacev1 "github.com/justmart/backend/gen/metric_iface/v1"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/metric"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/servicetest"
	stocksvc "github.com/justmart/backend/internal/service/stock"
)

// stockFixture is the stock analytic service with its report subscribed on a test registry, in MAIN, owner-scoped.
type stockFixture struct {
	an      *stocksvc.StockAnalytic
	reg     *events.Registry
	ctx     context.Context
	db      *gorm.DB
	ownerID string
}

func newStockFixture(t *testing.T) *stockFixture {
	t.Helper()
	db, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, db, cfg)
	an := stocksvc.NewStockAnalytic(db)
	reg := events.NewRegistry()
	an.RegisterEventHandlers(reg)
	return &stockFixture{an: an, reg: reg, ctx: servicetest.OwnerCtx(context.Background(), ownerID), db: db, ownerID: ownerID}
}

// at is a local moment.
func at(day string, hour int) time.Time {
	d, err := time.ParseInLocation(metric.DayLayout, day, time.Local)
	if err != nil {
		panic(err)
	}
	return d.Add(time.Duration(hour) * time.Hour)
}

// lot creates a batch of product with its cost a unit and its expiry day.
func (f *stockFixture) lot(t *testing.T, product string, cost int64, expiry string) string {
	t.Helper()
	exp, err := time.Parse(metric.DayLayout, expiry)
	require.NoError(t, err)
	b := model.Batch{ProductID: product, BatchNumber: "L-" + expiry, ExpiryDate: exp, CostPrice: cost, ReceivedAt: time.Now()}
	require.NoError(t, f.db.Create(&b).Error)
	return b.ID
}

// move writes a stock movement of qty units of batch in MAIN at when (the model's hook announces it).
func (f *stockFixture) move(t *testing.T, batch string, qty int32, when time.Time) {
	t.Helper()
	require.NoError(t, f.db.Create(&model.StockMovement{BatchID: batch, Qty: qty, Type: "ADJUSTMENT", Reason: "test",
		UserID: f.ownerID, WarehouseID: mainWarehouseID, CreatedAt: when}).Error)
}

// fold applies every stock event the report has not applied yet, oldest first.
func (f *stockFixture) fold(t *testing.T) {
	t.Helper()
	var ids []int64
	require.NoError(t, f.db.Raw("SELECT id FROM event_outbox WHERE topic IN ? ORDER BY id",
		[]string{events.TopicStockMoved, events.TopicPurchaseOrderChanged}).Scan(&ids).Error)
	for _, id := range ids {
		_, err := f.reg.Apply(f.ctx, f.db, stocksvc.ReportSubscriber, id)
		require.NoError(t, err)
	}
}

// rows reads stock_daily_reports as sorted "day batch qty" lines.
func (f *stockFixture) rows(t *testing.T) []string {
	t.Helper()
	var rs []struct {
		Day     string
		BatchID string
		Qty     int64
	}
	day := metric.BucketExpr(f.db, metricifacev1.GroupType_GROUP_TYPE_DAILY, "day")
	require.NoError(t, f.db.Raw("SELECT "+day+" AS day, CAST(batch_id AS TEXT) AS batch_id, qty FROM stock_daily_reports").
		Scan(&rs).Error)
	var out []string
	for _, r := range rs {
		out = append(out, fmt.Sprintf("%s %s %d", r.Day, r.BatchID, r.Qty))
	}
	sort.Strings(out)
	return out
}

func readyRequest(group metricifacev1.GroupType, from, to string, keys *metricifacev1.MetricKeys, extra ...*metricifacev1.FilterItem) *inventoryifacev1.MetricDataRequest {
	return &inventoryifacev1.MetricDataRequest{
		GroupBy: group,
		Filters: append([]*metricifacev1.FilterItem{{F: &metricifacev1.FilterItem_DateRangeFilter{
			DateRangeFilter: &metricifacev1.DateRangeFilter{DateMin: from, DateMax: to}}}}, extra...),
		Keys:      keys,
		MetricIds: []string{"metrics/stock/ready"},
	}
}

func (f *stockFixture) data(t *testing.T, req *inventoryifacev1.MetricDataRequest) *inventoryifacev1.MetricDataResponse {
	t.Helper()
	resp, err := f.an.MetricData(f.ctx, connect.NewRequest(req))
	require.NoError(t, err)
	return resp.Msg
}

func ready(units, value, ongoing, expUnits, expValue int64) *inventoryifacev1.ReadyStockMetric {
	return &inventoryifacev1.ReadyStockMetric{Units: units, Value: value, Ongoing: ongoing,
		ExpiringUnits: expUnits, ExpiringValue: expValue}
}

func requireReady(t *testing.T, want, got *inventoryifacev1.ReadyStockMetric, msg string) {
	t.Helper()
	require.Equal(t, want.String(), got.String(), msg)
}

// readyLedger: product A has a long-dated lot (500), a lot expiring 2020-03-25 (700) and one expiring 2020-03-03
// (100); product B gets a lot expiring 2020-04-10 (300) on 03-04.
type readyLedger struct {
	productA, productB        string
	longLot, midLot, shortLot string
	laterLot                  string
}

func (f *stockFixture) seedLedger(t *testing.T) readyLedger {
	t.Helper()
	l := readyLedger{productA: seedProduct(t, f.db), productB: seedProduct(t, f.db)}
	l.longLot = f.lot(t, l.productA, 500, "2099-12-31")
	l.midLot = f.lot(t, l.productA, 700, "2020-03-25")
	l.shortLot = f.lot(t, l.productA, 100, "2020-03-03")
	l.laterLot = f.lot(t, l.productB, 300, "2020-04-10")
	f.move(t, l.longLot, 10, at("2020-03-02", 9))
	f.move(t, l.midLot, 5, at("2020-03-02", 10))
	f.move(t, l.shortLot, 2, at("2020-03-02", 11))
	f.move(t, l.longLot, -3, at("2020-03-04", 9))
	f.move(t, l.laterLot, 4, at("2020-03-04", 23))
	return l
}

// Units and value are what is on hand at the close of each day; expiring counts the lots on hand that expire within
// the 30 days from that day (a lot expiring that very day included, an expired one not), each at its lot's cost.
func TestStockReport_ReadyStockIsAPositionOnEachDay(t *testing.T) {
	t.Parallel()
	f := newStockFixture(t)
	f.seedLedger(t)
	f.fold(t)

	resp := f.data(t, readyRequest(metricifacev1.GroupType_GROUP_TYPE_DAILY, "2020-03-01", "2020-03-05",
		metric.KeysOf(metricifacev1.GroupType_GROUP_TYPE_DAILY, []string{"2020-03-01", "2020-03-02", "2020-03-03", "2020-03-04", "2020-03-05"})))
	byDay := resp.MetricDatas[0].GetReadyStockByKey().GetItems()
	require.Contains(t, byDay, "2020-03-01", "a day before any stock is all zero, never missing")
	requireReady(t, ready(0, 0, 0, 0, 0), byDay["2020-03-01"], "03-01")
	requireReady(t, ready(17, 8700, 0, 7, 3700), byDay["2020-03-02"], "03-02: the short lot expires within 30 days")
	requireReady(t, ready(17, 8700, 0, 7, 3700), byDay["2020-03-03"], "03-03: a lot expiring that day still counts")
	requireReady(t, ready(18, 8400, 0, 5, 3500), byDay["2020-03-04"], "03-04: the short lot has expired, the B lot is 37 days out")
	requireReady(t, ready(18, 8400, 0, 5, 3500), byDay["2020-03-05"], "03-05: a quiet day keeps the position")

	// Asked from a day with movements: that day's rows are in its position once, not twice.
	from02 := f.data(t, readyRequest(metricifacev1.GroupType_GROUP_TYPE_DAILY, "2020-03-02", "2020-03-04",
		metric.KeysOf(metricifacev1.GroupType_GROUP_TYPE_DAILY, []string{"2020-03-02", "2020-03-04"})))
	requireReady(t, ready(17, 8700, 0, 7, 3700), from02.MetricDatas[0].GetReadyStockByKey().GetItems()["2020-03-02"], "03-02 first")
	requireReady(t, ready(18, 8400, 0, 5, 3500), from02.MetricDatas[0].GetReadyStockByKey().GetItems()["2020-03-04"], "03-04 after")

	// The window is 30 days from the day, that day included: the B lot (04-10) enters it on 03-12, not 03-11 (the mid
	// lot, 03-25, is in it on both).
	edge := f.data(t, readyRequest(metricifacev1.GroupType_GROUP_TYPE_DAILY, "2020-03-11", "2020-03-12",
		metric.KeysOf(metricifacev1.GroupType_GROUP_TYPE_DAILY, []string{"2020-03-11", "2020-03-12"})))
	requireReady(t, ready(18, 8400, 0, 5, 3500), edge.MetricDatas[0].GetReadyStockByKey().GetItems()["2020-03-11"], "03-11")
	requireReady(t, ready(18, 8400, 0, 9, 4700), edge.MetricDatas[0].GetReadyStockByKey().GetItems()["2020-03-12"], "03-12")

	// The headline is the position on the range's last day, not a sum of the days.
	sum := f.data(t, readyRequest(metricifacev1.GroupType_GROUP_TYPE_SUMMARY, "2020-03-01", "2020-03-03", nil))
	requireReady(t, ready(17, 8700, 0, 7, 3700), sum.MetricDatas[0].GetReadyStockSummary(), "summary to 03-03")

	// A month reads its last day: on 03-31 only the B lot (04-10) is within 30 days; the mid lot (03-25) expired.
	month := f.data(t, readyRequest(metricifacev1.GroupType_GROUP_TYPE_MONTHLY, "2020-03-01", "2020-03-31",
		metric.KeysOf(metricifacev1.GroupType_GROUP_TYPE_MONTHLY, []string{"2020-03-01"})))
	requireReady(t, ready(18, 8400, 0, 4, 1200), month.MetricDatas[0].GetReadyStockByKey().GetItems()["2020-03-01"], "March")

	// A period cut by the range reads the range's last day.
	cut := f.data(t, readyRequest(metricifacev1.GroupType_GROUP_TYPE_MONTHLY, "2020-03-01", "2020-03-02",
		metric.KeysOf(metricifacev1.GroupType_GROUP_TYPE_MONTHLY, []string{"2020-03-01"})))
	requireReady(t, ready(17, 8700, 0, 7, 3700), cut.MetricDatas[0].GetReadyStockByKey().GetItems()["2020-03-01"], "March to 03-02")
}

func TestStockReport_ByProductAndTheProductFilter(t *testing.T) {
	t.Parallel()
	f := newStockFixture(t)
	l := f.seedLedger(t)
	f.fold(t)
	nobody := seedProduct(t, f.db)

	resp := f.data(t, readyRequest(metricifacev1.GroupType_GROUP_TYPE_PRODUCT, "2020-03-01", "2020-03-04",
		metric.KeysOf(metricifacev1.GroupType_GROUP_TYPE_PRODUCT, []string{l.productA, l.productB, nobody})))
	items := resp.MetricDatas[0].GetReadyStockByKey().GetItems()
	requireReady(t, ready(14, 7200, 0, 5, 3500), items[l.productA], "A on 03-04")
	requireReady(t, ready(4, 1200, 0, 0, 0), items[l.productB], "B on 03-04")
	requireReady(t, ready(0, 0, 0, 0, 0), items[nobody], "a product with no stock comes back all zero")

	onlyB := &metricifacev1.FilterItem{F: &metricifacev1.FilterItem_ProductFilter{
		ProductFilter: &metricifacev1.ProductFilter{ProductId: l.productB}}}
	sum := f.data(t, readyRequest(metricifacev1.GroupType_GROUP_TYPE_SUMMARY, "2020-03-01", "2020-03-04", nil, onlyB))
	requireReady(t, ready(4, 1200, 0, 0, 0), sum.MetricDatas[0].GetReadyStockSummary(), "the product filter scopes the headline")
}

func TestStockReport_SearchRanksByThePositionOnTheLastDay(t *testing.T) {
	t.Parallel()
	f := newStockFixture(t)
	l := f.seedLedger(t)
	soldOut := seedProduct(t, f.db)
	gone := f.lot(t, soldOut, 900, "2099-12-31")
	f.move(t, gone, 3, at("2020-03-02", 9))
	f.move(t, gone, -3, at("2020-03-03", 9))
	f.fold(t)

	search := func(field string, asc bool, offset, limit int32) *inventoryifacev1.MetricSearchResponse {
		t.Helper()
		dir := metricifacev1.SortType_SORT_TYPE_DESC
		if asc {
			dir = metricifacev1.SortType_SORT_TYPE_ASC
		}
		resp, err := f.an.MetricSearch(f.ctx, connect.NewRequest(&inventoryifacev1.MetricSearchRequest{
			GroupBy: metricifacev1.GroupType_GROUP_TYPE_PRODUCT,
			Filters: []*metricifacev1.FilterItem{{F: &metricifacev1.FilterItem_DateRangeFilter{
				DateRangeFilter: &metricifacev1.DateRangeFilter{DateMin: "2020-03-01", DateMax: "2020-03-04"}}}},
			Sort: &metricifacev1.MetricSort{MetricId: "metrics/stock/ready", Field: field, SortType: dir},
			Page: &metricifacev1.PaginationFilter{Offset: offset, Limit: limit},
		}))
		require.NoError(t, err)
		return resp.Msg
	}
	page := search("units", false, 0, 1)
	require.Equal(t, []string{l.productA}, page.GetKeys().GetIds().GetIds(), "A has 14, B 4")
	require.True(t, page.HasNext)
	last := search("units", false, 1, 1)
	require.Equal(t, []string{l.productB}, last.GetKeys().GetIds().GetIds())
	require.False(t, last.HasNext, "the sold-out product has nothing on hand: no row")
	require.Equal(t, []string{l.productB, l.productA}, search("units", true, 0, 10).GetKeys().GetIds().GetIds())

	// A tie (B and a twin holding the same value on 03-04) is broken by the key, DESC.
	twin := seedProduct(t, f.db)
	twinLot := f.lot(t, twin, 300, "2020-04-10")
	f.move(t, twinLot, 4, at("2020-03-04", 8))
	f.fold(t)
	ties := search("value", false, 0, 10).GetKeys().GetIds().GetIds()
	require.Len(t, ties, 3)
	require.Equal(t, l.productA, ties[0])
	tied := []string{l.productB, twin}
	sort.Sort(sort.Reverse(sort.StringSlice(tied)))
	require.Equal(t, tied, ties[1:], "B and its twin both hold 1200: the key DESC orders them")

	days, err := f.an.MetricSearch(f.ctx, connect.NewRequest(&inventoryifacev1.MetricSearchRequest{
		GroupBy: metricifacev1.GroupType_GROUP_TYPE_DAILY,
		Filters: []*metricifacev1.FilterItem{{F: &metricifacev1.FilterItem_DateRangeFilter{
			DateRangeFilter: &metricifacev1.DateRangeFilter{DateMin: "2020-03-01", DateMax: "2020-03-05"}}}},
		Sort: &metricifacev1.MetricSort{MetricId: "metrics/stock/ready", Field: "expiring_units",
			SortType: metricifacev1.SortType_SORT_TYPE_DESC},
		Page: &metricifacev1.PaginationFilter{Limit: 10},
	}))
	require.NoError(t, err)
	require.Equal(t, []string{"2020-03-03", "2020-03-02", "2020-03-05", "2020-03-04"}, days.Msg.GetKeys().GetDays().GetDays(),
		"days rank by their position (7, 7, 5, 5; ties by the day DESC); 03-01 held nothing")
}

// Each event recomputes its cell from the ledger: applying them again, or rebuilding from scratch, lands the same rows.
func TestStockReport_RefoldAndRebuildLandTheFoldedRows(t *testing.T) {
	t.Parallel()
	f := newStockFixture(t)
	l := f.seedLedger(t)
	f.fold(t)
	folded := f.rows(t)
	require.ElementsMatch(t, []string{
		"2020-03-02 " + l.longLot + " 10", "2020-03-02 " + l.midLot + " 5", "2020-03-02 " + l.shortLot + " 2",
		"2020-03-04 " + l.longLot + " -3", "2020-03-04 " + l.laterLot + " 4",
	}, folded)

	require.NoError(t, f.db.Where("subscriber = ?", stocksvc.ReportSubscriber).Delete(&events.Consumed{}).Error)
	f.fold(t)
	require.Equal(t, folded, f.rows(t), "a redelivered event lands the same cell")

	// Two movements of one lot on one day are one cell; a movement netting it to zero drops the row.
	f.move(t, l.laterLot, -4, at("2020-03-04", 23))
	f.fold(t)
	require.NotContains(t, f.rows(t), "2020-03-04 "+l.laterLot+" 4")
	for _, r := range f.rows(t) {
		require.NotContains(t, r, l.laterLot, "the B lot nets to 0 on 03-04")
	}

	afterFold := f.rows(t)
	require.NoError(t, f.db.Transaction(stocksvc.RebuildReports))
	require.Equal(t, afterFold, f.rows(t), "the rebuild is the same sums as the fold")
}

func TestStockReport_EnsureReportsRebuildsOnlyWhenNotBuilt(t *testing.T) {
	t.Parallel()
	f := newStockFixture(t)
	l := f.seedLedger(t) // movements written before the report existed: nothing folded
	rebuilt, err := stocksvc.EnsureReports(f.ctx, f.db)
	require.NoError(t, err)
	require.True(t, rebuilt)
	require.Len(t, f.rows(t), 5, "history is backfilled")
	require.Contains(t, f.rows(t), "2020-03-04 "+l.laterLot+" 4")

	rebuilt, err = stocksvc.EnsureReports(f.ctx, f.db)
	require.NoError(t, err)
	require.False(t, rebuilt, "built by this version: left alone")
}

func TestStockReport_EveryMovementAnnouncesItself(t *testing.T) {
	t.Parallel()
	f := newStockFixture(t)
	product := seedProduct(t, f.db)
	batch := f.lot(t, product, 100, "2099-12-31")
	when := at("2020-03-02", 9)
	f.move(t, batch, 3, when)

	var outbox []events.Outbox
	require.NoError(t, f.db.Where("topic = ?", events.TopicStockMoved).Find(&outbox).Error)
	require.Len(t, outbox, 1)
	var p events.StockMoved
	require.NoError(t, events.Event{Payload: []byte(outbox[0].Payload)}.Decode(&p))
	require.Equal(t, events.StockMoved{WarehouseID: mainWarehouseID, BatchID: batch, OccurredAt: when.Unix()}, p)
}

func TestStockReport_AsOfIsTheOldestEventNotFoldedYet(t *testing.T) {
	t.Parallel()
	f := newStockFixture(t)
	product := seedProduct(t, f.db)
	f.move(t, f.lot(t, product, 100, "2099-12-31"), 3, at("2020-03-02", 9))
	created := time.Now().Add(-2 * time.Hour).Truncate(time.Second)
	require.NoError(t, f.db.Exec("UPDATE event_outbox SET created_at = ? WHERE topic = ?", created, events.TopicStockMoved).Error)

	req := readyRequest(metricifacev1.GroupType_GROUP_TYPE_SUMMARY, "2020-03-01", "2020-03-05", nil)
	require.Equal(t, created.Unix(), f.data(t, req).AsOfUnix, "a stuck fold shows as an old time")
	f.fold(t)
	require.InDelta(t, time.Now().Unix(), f.data(t, req).AsOfUnix, 5, "nothing waiting: now")
}

// A range or period reaching past today reads today's position (a lot expiring in 10 days is expiring now, not
// expired by the range's end); a period that starts after today has no position yet.
func TestStockReport_NeverReadsAPositionAfterToday(t *testing.T) {
	t.Parallel()
	f := newStockFixture(t)
	product := seedProduct(t, f.db)
	today := metric.Today()
	soon, err := metric.AddDays(today, 10)
	require.NoError(t, err)
	f.move(t, f.lot(t, product, 100, soon), 6, time.Now())
	f.fold(t)

	end, err := metric.AddDays(today, 60)
	require.NoError(t, err)
	sum := f.data(t, readyRequest(metricifacev1.GroupType_GROUP_TYPE_SUMMARY, today, end, nil))
	requireReady(t, ready(6, 600, 0, 6, 600), sum.MetricDatas[0].GetReadyStockSummary(), "summary to 60 days out")

	thisMonth := today[:8] + "01"
	next, err := metric.BucketLastDay(metricifacev1.GroupType_GROUP_TYPE_MONTHLY, thisMonth)
	require.NoError(t, err)
	nextMonth, err := metric.AddDays(next, 1)
	require.NoError(t, err)
	months := f.data(t, readyRequest(metricifacev1.GroupType_GROUP_TYPE_MONTHLY, thisMonth, end,
		metric.KeysOf(metricifacev1.GroupType_GROUP_TYPE_MONTHLY, []string{thisMonth, nextMonth})))
	items := months.MetricDatas[0].GetReadyStockByKey().GetItems()
	requireReady(t, ready(6, 600, 0, 6, 600), items[thisMonth], "this month reads today")
	requireReady(t, ready(0, 0, 0, 0, 0), items[nextMonth], "next month has no position yet")
}
