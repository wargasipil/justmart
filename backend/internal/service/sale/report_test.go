package sale_test

import (
	"context"
	"fmt"
	"maps"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	metricifacev1 "github.com/justmart/backend/gen/metric_iface/v1"
	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/metric"
	"github.com/justmart/backend/internal/model"
	salesvc "github.com/justmart/backend/internal/service/sale"
	"github.com/justmart/backend/internal/service/servicetest"
)

// reportFixture is a sale service, its analytic service with the sale report subscribed on a test registry, and two
// products with stock in MAIN (each batch costs 500 a unit).
type reportFixture struct {
	svc      *salesvc.SaleService
	an       *salesvc.SaleAnalytic
	reg      *events.Registry
	ctx      context.Context // the owner's
	db       *gorm.DB
	ownerID  string
	productA string // sells at 2000
	productB string // sells at 3000
	lotA     string // productA's one lot
}

func newReportFixture(t *testing.T) *reportFixture {
	t.Helper()
	svc, ctx, db, ownerID := newSaleSvc(t)
	an := salesvc.NewSaleAnalytic(db)
	reg := events.NewRegistry()
	an.RegisterEventHandlers(reg)
	f := &reportFixture{svc: svc, an: an, reg: reg, ctx: ctx, db: db, ownerID: ownerID}
	f.productA = seedProduct(t, db, "rpt-a", "Paracetamol", 2000)
	f.lotA = seedStock(t, db, f.productA, ownerID, 500)
	f.productB = seedProduct(t, db, "rpt-b", "Amoxicillin", 3000)
	seedStock(t, db, f.productB, ownerID, 500)
	return f
}

// at is a local moment.
func at(day string, hour, minute int) time.Time {
	d, err := time.ParseInLocation(metric.DayLayout, day, time.Local)
	if err != nil {
		panic(err)
	}
	return d.Add(time.Duration(hour)*time.Hour + time.Duration(minute)*time.Minute)
}

// sell completes a sale of qty units of product as ctx's user, then dates it at when.
func (f *reportFixture) sell(t *testing.T, ctx context.Context, product string, qty int32, when time.Time) string {
	t.Helper()
	id := startDraft(t, f.svc, ctx)
	completeOne(t, f.svc, ctx, product, id, qty, 1_000_000)
	require.NoError(t, f.db.Exec("UPDATE sales SET completed_at = ? WHERE id = ?", when, id).Error)
	return id
}

// refund refunds a sale (goods back to stock), then dates the refund at when. The refund window counts from the
// completion, so the sale is briefly completed "now" for the RPC and its own date put back after.
func (f *reportFixture) refund(t *testing.T, id string, when time.Time) {
	t.Helper()
	f.refundAs(t, id, when, true)
}

// refundAs is refund with the till's restock switch: false is a money-only refund (the goods stay with the customer).
func (f *reportFixture) refundAs(t *testing.T, id string, when time.Time, restock bool) {
	t.Helper()
	var completed time.Time
	require.NoError(t, f.db.Raw("SELECT completed_at FROM sales WHERE id = ?", id).Scan(&completed).Error)
	require.NoError(t, f.db.Exec("UPDATE sales SET completed_at = ? WHERE id = ?", time.Now(), id).Error)
	_, err := f.svc.RefundSale(f.ctx, connect.NewRequest(&posifacev1.RefundSaleRequest{SaleId: id, Reason: "test", Restock: restock}))
	require.NoError(t, err)
	require.NoError(t, f.db.Exec("UPDATE sales SET completed_at = ?, refunded_at = ? WHERE id = ?", completed, when, id).Error)
}

// fold applies every sale event the report has not applied yet, oldest first.
func (f *reportFixture) fold(t *testing.T) {
	t.Helper()
	var ids []int64
	require.NoError(t, f.db.Raw("SELECT id FROM event_outbox WHERE topic IN ? ORDER BY id",
		[]string{events.TopicSaleCompleted, events.TopicSaleRefunded}).Scan(&ids).Error)
	for _, id := range ids {
		_, err := f.reg.Apply(f.ctx, f.db, salesvc.ReportSubscriber, id)
		require.NoError(t, err)
	}
}

// refold forgets the report's claims and folds every sale event again.
func (f *reportFixture) refold(t *testing.T) {
	t.Helper()
	require.NoError(t, f.db.Where("subscriber = ?", salesvc.ReportSubscriber).Delete(&events.Consumed{}).Error)
	f.fold(t)
}

var reportColumns = map[string]string{
	"sale_daily_reports": "CAST(warehouse_id AS TEXT), CAST(user_id AS TEXT), customer_id, " +
		"revenue, cogs, sales_count, service_fee, discount",
	"sale_item_daily_reports": "CAST(warehouse_id AS TEXT), CAST(product_id AS TEXT), CAST(user_id AS TEXT), " +
		"item_revenue, cogs, qty_sold",
	"sale_refund_daily_reports": "CAST(warehouse_id AS TEXT), CAST(user_id AS TEXT), customer_id, " +
		"refund_count, refund_amount, restocked_count",
}

// rows reads a report table as sorted lines, the day first.
func (f *reportFixture) rows(t *testing.T, table string) []string {
	t.Helper()
	day := metric.BucketExpr(f.db, metricifacev1.GroupType_GROUP_TYPE_DAILY, "day")
	rs, err := f.db.Raw("SELECT " + day + ", " + reportColumns[table] + " FROM " + table).Rows()
	require.NoError(t, err)
	defer rs.Close()
	cols, err := rs.Columns()
	require.NoError(t, err)
	var out []string
	for rs.Next() {
		vals := make([]any, len(cols))
		ptrs := make([]any, len(cols))
		for i := range vals {
			ptrs[i] = &vals[i]
		}
		require.NoError(t, rs.Scan(ptrs...))
		line := ""
		for i, v := range vals {
			if b, ok := v.([]byte); ok {
				v = string(b)
			}
			if i > 0 {
				line += " "
			}
			line += fmt.Sprint(v)
		}
		out = append(out, line)
	}
	sort.Strings(out)
	return out
}

func dataRequest(group metricifacev1.GroupType, from, to string, keys *metricifacev1.MetricKeys, ids ...string) *posifacev1.MetricDataRequest {
	return &posifacev1.MetricDataRequest{
		GroupBy: group,
		Filters: []*metricifacev1.FilterItem{{F: &metricifacev1.FilterItem_DateRangeFilter{
			DateRangeFilter: &metricifacev1.DateRangeFilter{DateMin: from, DateMax: to}}}},
		Keys:      keys,
		MetricIds: ids,
	}
}

func days(keys ...string) *metricifacev1.MetricKeys {
	return metric.KeysOf(metricifacev1.GroupType_GROUP_TYPE_DAILY, keys)
}

func TestSaleReport_ASaleCountsOnItsDayAndARefundTakesItBackOnTheRefundDay(t *testing.T) {
	t.Parallel()
	f := newReportFixture(t)
	f.sell(t, f.ctx, f.productA, 2, at("2026-12-01", 10, 0)) // 4000, cogs 1000
	refunded := f.sell(t, f.ctx, f.productB, 1, at("2026-12-01", 11, 0))
	f.refund(t, refunded, at("2026-12-03", 15, 0)) // 3000, cogs 500, back on 12-03
	f.fold(t)

	walkIn := mainWarehouseID + " " + f.ownerID + " "
	require.Equal(t, []string{
		"2026-12-01 " + walkIn + " 7000 1500 2 0 0",
		"2026-12-03 " + walkIn + " -3000 -500 -1 0 0",
	}, f.rows(t, "sale_daily_reports"))
	require.ElementsMatch(t, []string{
		"2026-12-01 " + mainWarehouseID + " " + f.productA + " " + f.ownerID + " 4000 1000 2",
		"2026-12-01 " + mainWarehouseID + " " + f.productB + " " + f.ownerID + " 3000 500 1",
		"2026-12-03 " + mainWarehouseID + " " + f.productB + " " + f.ownerID + " -3000 -500 -1",
	}, f.rows(t, "sale_item_daily_reports"))

	// Through the RPC: the past day keeps the refunded sale; the refund day carries it back; the range nets it.
	resp, err := f.an.MetricData(f.ctx, connect.NewRequest(dataRequest(metricifacev1.GroupType_GROUP_TYPE_DAILY,
		"2026-12-01", "2026-12-03", days("2026-12-01", "2026-12-02", "2026-12-03"), "metrics/sales")))
	require.NoError(t, err)
	byDay := resp.Msg.MetricDatas[0].GetSalesByKey().GetItems()
	require.Equal(t, int64(7000), byDay["2026-12-01"].GetRevenue())
	require.Equal(t, int64(5500), byDay["2026-12-01"].GetProfit())
	require.Contains(t, byDay, "2026-12-02", "a quiet day is all zero, never missing")
	require.Equal(t, int64(0), byDay["2026-12-02"].GetRevenue())
	require.Equal(t, int64(-3000), byDay["2026-12-03"].GetRevenue())
	require.Equal(t, int64(-1), byDay["2026-12-03"].GetSalesCount())

	resp, err = f.an.MetricData(f.ctx, connect.NewRequest(dataRequest(metricifacev1.GroupType_GROUP_TYPE_SUMMARY,
		"2026-12-01", "2026-12-03", nil, "metrics/sales")))
	require.NoError(t, err)
	require.Equal(t, int64(4000), resp.Msg.MetricDatas[0].GetSalesSummary().GetRevenue())
	require.Equal(t, int64(1), resp.Msg.MetricDatas[0].GetSalesSummary().GetSalesCount())
}

func TestSaleReport_ASaleAfterLocalMidnightIsOnItsLocalDay(t *testing.T) {
	t.Parallel()
	f := newReportFixture(t)
	f.sell(t, f.ctx, f.productA, 1, at("2026-12-02", 0, 30))
	f.sell(t, f.ctx, f.productA, 1, at("2026-12-01", 23, 59))
	f.fold(t)
	rows := f.rows(t, "sale_daily_reports")
	require.Len(t, rows, 2)
	require.Contains(t, rows[0], "2026-12-01 ")
	require.Contains(t, rows[1], "2026-12-02 ")
}

// The fold and the rebuild are the same sums: a rebuild over the same sales lands the same rows, and folding every
// event again changes nothing.
func TestSaleReport_RebuildAndRefoldLandTheFoldedRows(t *testing.T) {
	t.Parallel()
	f := newReportFixture(t)
	cashierID := seedCashier(t, f.db, "rpt-cashier@example.com")
	cashier := servicetest.CtxAs(context.Background(), "CASHIER", cashierID)
	customer := model.Customer{Name: "Bu Sari"}
	require.NoError(t, f.db.Create(&customer).Error)

	s1 := f.sell(t, f.ctx, f.productA, 3, at("2026-12-01", 9, 0))
	s2 := f.sell(t, cashier, f.productB, 2, at("2026-12-01", 12, 0))
	s3 := f.sell(t, cashier, f.productA, 1, at("2026-12-02", 8, 0))
	s4 := f.sell(t, f.ctx, f.productB, 1, at("2026-12-02", 20, 0))
	// A customer, a service fee, cart and line discounts, as the till would have resolved them.
	require.NoError(t, f.db.Exec("UPDATE sales SET customer_id = ?, biaya_jasa = 1000, cart_discount = 200, total = total + 800 WHERE id = ?",
		customer.ID, s2).Error)
	require.NoError(t, f.db.Exec("UPDATE sale_items SET line_discount = 100, line_total = line_total - 100 WHERE sale_id = ?", s1).Error)
	require.NoError(t, f.db.Exec("UPDATE sales SET total = total - 100 WHERE id = ?", s1).Error)
	f.refund(t, s3, at("2026-12-04", 10, 0))
	f.refund(t, s4, at("2026-12-02", 21, 0))         // refunded the same day: its cells net to nothing
	f.refundAs(t, s2, at("2026-12-05", 9, 0), false) // money-only: a refund, not a restocked one
	f.fold(t)

	folded := map[string][]string{}
	for table := range reportColumns {
		folded[table] = f.rows(t, table)
	}
	require.Contains(t, folded["sale_daily_reports"],
		"2026-12-01 "+mainWarehouseID+" "+cashierID+" "+customer.ID+" 6800 1000 1 1000 200")
	require.Contains(t, folded["sale_daily_reports"],
		"2026-12-01 "+mainWarehouseID+" "+f.ownerID+"  5900 1500 1 0 100")
	require.ElementsMatch(t, []string{
		"2026-12-02 " + mainWarehouseID + " " + f.ownerID + "  1 3000 1",
		"2026-12-04 " + mainWarehouseID + " " + cashierID + "  1 2000 1",
		"2026-12-05 " + mainWarehouseID + " " + cashierID + " " + customer.ID + " 1 6800 0",
	}, folded["sale_refund_daily_reports"])

	f.refold(t)
	for table := range reportColumns {
		require.Equal(t, folded[table], f.rows(t, table), "refolding %s", table)
	}

	// The rebuilds start from tables gone wrong: a cell lost and one that never was.
	require.NoError(t, f.db.Exec("DELETE FROM sale_refund_daily_reports WHERE refund_amount = 6800").Error)
	require.NoError(t, f.db.Exec(`INSERT INTO sale_refund_daily_reports
	       (day, warehouse_id, user_id, customer_id, refund_count, refund_amount, restocked_count)
	VALUES (`+metric.DayArg(f.db)+`, ?, ?, '', 9, 9, 9)`, "2026-11-30", mainWarehouseID, f.ownerID).Error)
	require.NoError(t, f.db.Transaction(salesvc.RebuildReports))
	require.NoError(t, f.db.Transaction(salesvc.RebuildRefundReports))
	for table := range reportColumns {
		require.Equal(t, folded[table], f.rows(t, table), "rebuilding %s", table)
	}
}

// The till's everyday flow, sell A, sell B, refund A, by one cashier for a walk-in customer: B's completion and A's
// refund recompute the same Sales and Product sales cells, and the bus folds the report's topics side by side (one
// consumer per topic). Both folds must land at the first try, with the sums a rebuild computes. On Postgres they
// collided on the cell's primary key (and the refund waited 30 s for its redelivery) until the bus ran one
// subscriber's events one at a time.
func TestSaleReport_TwoFoldsOfOneCellSideBySide(t *testing.T) {
	t.Parallel()
	f := newReportFixture(t)
	const rounds = 6
	for i := range rounds {
		day := fmt.Sprintf("2026-11-%02d", i+1)
		a := f.sell(t, f.ctx, f.productA, 1, at(day, 9, 0))
		f.fold(t) // A's completion is in its cells before the race
		f.sell(t, f.ctx, f.productA, 2, at(day, 10, 0))
		f.refund(t, a, at(day, 11, 0))

		var pending []int64
		require.NoError(t, f.db.Raw(`SELECT id FROM event_outbox o WHERE topic IN ?
		   AND NOT EXISTS (SELECT 1 FROM event_consumed c WHERE c.outbox_id = o.id AND c.subscriber = ?) ORDER BY id`,
			[]string{events.TopicSaleCompleted, events.TopicSaleRefunded}, salesvc.ReportSubscriber).Scan(&pending).Error)
		require.Len(t, pending, 2, "B's completion and A's refund")

		start := make(chan struct{})
		errs := make([]error, len(pending))
		var wg sync.WaitGroup
		for j, id := range pending {
			wg.Add(1)
			go func() {
				defer wg.Done()
				<-start
				_, errs[j] = f.reg.Apply(f.ctx, f.db, salesvc.ReportSubscriber, id)
			}()
		}
		close(start)
		wg.Wait()
		for _, err := range errs {
			require.NoError(t, err, "%s: each fold lands at the first try", day)
		}
	}

	folded := map[string][]string{}
	for table := range reportColumns {
		folded[table] = f.rows(t, table)
	}
	walkIn := mainWarehouseID + " " + f.ownerID + " "
	require.Contains(t, folded["sale_daily_reports"], "2026-11-01 "+walkIn+" 4000 1000 1 0 0",
		"A and B sold, A taken back: B's 4000 is left")
	require.Contains(t, folded["sale_refund_daily_reports"], "2026-11-01 "+walkIn+" 1 2000 1")
	require.NoError(t, f.db.Transaction(salesvc.RebuildReports))
	require.NoError(t, f.db.Transaction(salesvc.RebuildRefundReports))
	for table := range reportColumns {
		require.Len(t, folded[table], rounds, "%s: one cell a day", table)
		require.Equal(t, folded[table], f.rows(t, table), "%s: the folds wrote the sums a rebuild computes", table)
	}
}

func TestSaleReport_EnsureReportsRebuildsOnlyWhenNotBuilt(t *testing.T) {
	t.Parallel()
	f := newReportFixture(t)
	f.sell(t, f.ctx, f.productA, 2, at("2026-12-01", 10, 0)) // history before the report existed: never folded

	rebuilt, err := salesvc.EnsureReports(f.ctx, f.db)
	require.NoError(t, err)
	require.True(t, rebuilt)
	require.Len(t, f.rows(t, "sale_daily_reports"), 1, "history is rebuilt")

	rebuilt, err = salesvc.EnsureReports(f.ctx, f.db)
	require.NoError(t, err)
	require.False(t, rebuilt, "built at this version: left alone")
}

// A refund counts in Refunds on the local day it was refunded, never on the sale's own day: one refund, its amount, and
// one restocked refund only when the goods went back to stock. A sale that is not refunded is not in Refunds at all.
func TestSaleReport_ARefundCountsInRefundsOnTheRefundDay(t *testing.T) {
	t.Parallel()
	f := newReportFixture(t)
	restocked := f.sell(t, f.ctx, f.productA, 2, at("2026-12-01", 10, 0)) // 4000
	moneyOnly := f.sell(t, f.ctx, f.productB, 1, at("2026-12-01", 11, 0)) // 3000
	f.sell(t, f.ctx, f.productA, 1, at("2026-12-02", 9, 0))               // kept: no refund
	afterMidnight := f.sell(t, f.ctx, f.productA, 1, at("2026-12-02", 10, 0))
	customer := model.Customer{Name: "Pak Joko"}
	require.NoError(t, f.db.Create(&customer).Error)
	theirs := f.sell(t, f.ctx, f.productB, 2, at("2026-12-02", 11, 0)) // 6000, same cashier, a customer's
	require.NoError(t, f.db.Exec("UPDATE sales SET customer_id = ? WHERE id = ?", customer.ID, theirs).Error)
	f.refundAs(t, restocked, at("2026-12-03", 15, 0), true)
	f.refundAs(t, moneyOnly, at("2026-12-03", 16, 0), false)
	f.refundAs(t, theirs, at("2026-12-03", 17, 0), true)         // the same day and cashier: its own cell
	f.refundAs(t, afterMidnight, at("2026-12-04", 0, 30), false) // local 00:30: the 4th, not the 3rd
	f.fold(t)

	walkIn := mainWarehouseID + " " + f.ownerID + " "
	require.ElementsMatch(t, []string{
		"2026-12-03 " + walkIn + " 2 7000 1",
		"2026-12-03 " + walkIn + customer.ID + " 1 6000 1",
		"2026-12-04 " + walkIn + " 1 2000 0",
	}, f.rows(t, "sale_refund_daily_reports"))

	// Through the RPC, beside Sales: the refund day carries the refunds while Sales takes them back on it.
	resp, err := f.an.MetricData(f.ctx, connect.NewRequest(dataRequest(metricifacev1.GroupType_GROUP_TYPE_DAILY,
		"2026-12-01", "2026-12-04", days("2026-12-01", "2026-12-03", "2026-12-04"),
		"metrics/sales/refunds", "metrics/sales")))
	require.NoError(t, err)
	byDay := resp.Msg.MetricDatas[0].GetSalesRefundsByKey().GetItems()
	require.Contains(t, byDay, "2026-12-01", "a day with no refund is all zero, never missing")
	require.Equal(t, int64(0), byDay["2026-12-01"].GetRefundCount(), "a refund is not on the sale's own day")
	require.Equal(t, int64(3), byDay["2026-12-03"].GetRefundCount())
	require.Equal(t, int64(13000), byDay["2026-12-03"].GetRefundAmount())
	require.Equal(t, int64(2), byDay["2026-12-03"].GetRestockedCount())
	require.Equal(t, int64(1), byDay["2026-12-04"].GetRefundCount())
	require.Equal(t, int64(0), byDay["2026-12-04"].GetRestockedCount())
	require.Equal(t, int64(-13000), resp.Msg.MetricDatas[1].GetSalesByKey().GetItems()["2026-12-03"].GetRevenue(),
		"the answers keep the asked order")

	resp, err = f.an.MetricData(f.ctx, connect.NewRequest(dataRequest(metricifacev1.GroupType_GROUP_TYPE_SUMMARY,
		"2026-12-01", "2026-12-04", nil, "metrics/sales/refunds")))
	require.NoError(t, err)
	summary := resp.Msg.MetricDatas[0].GetSalesRefundsSummary()
	require.Equal(t, int64(4), summary.GetRefundCount())
	require.Equal(t, int64(15000), summary.GetRefundAmount())
	require.Equal(t, int64(2), summary.GetRestockedCount())
}

// The Refunds table is built on its own version: an install whose sale tables were built before Refunds existed builds
// only Refunds (history included) at its next boot, and leaves the built tables alone.
func TestSaleReport_EnsureReportsBuildsRefundsOnItsOwn(t *testing.T) {
	t.Parallel()
	f := newReportFixture(t)
	id := f.sell(t, f.ctx, f.productA, 2, at("2026-12-01", 10, 0))
	f.refund(t, id, at("2026-12-02", 10, 0)) // history: never folded
	rebuilt, err := salesvc.EnsureReports(f.ctx, f.db)
	require.NoError(t, err)
	require.True(t, rebuilt)
	require.Len(t, f.rows(t, "sale_refund_daily_reports"), 1, "refund history is built")

	// The upgrade: the sale tables are built, the refund report has never been.
	require.NoError(t, f.db.Exec("DELETE FROM analytic_report_builds WHERE name = 'sale_refund'").Error)
	require.NoError(t, f.db.Exec("DELETE FROM sale_refund_daily_reports").Error)
	require.NoError(t, f.db.Exec("DELETE FROM sale_daily_reports").Error) // a mark: rebuilding Sales would refill it
	rebuilt, err = salesvc.EnsureReports(f.ctx, f.db)
	require.NoError(t, err)
	require.True(t, rebuilt)
	require.Equal(t, []string{"2026-12-02 " + mainWarehouseID + " " + f.ownerID + "  1 4000 1"},
		f.rows(t, "sale_refund_daily_reports"))
	require.Empty(t, f.rows(t, "sale_daily_reports"), "the sale tables, already built, are left alone")

	rebuilt, err = salesvc.EnsureReports(f.ctx, f.db)
	require.NoError(t, err)
	require.False(t, rebuilt, "both built at their versions: left alone")
}

func TestSaleReport_AsOfIsTheOldestEventNotFoldedYet(t *testing.T) {
	t.Parallel()
	f := newReportFixture(t)
	f.sell(t, f.ctx, f.productA, 1, at("2026-12-01", 10, 0))
	// The event has waited two hours (a stuck fold): "as of" must say so, not "now".
	created := time.Now().Add(-2 * time.Hour).Truncate(time.Second)
	require.NoError(t, f.db.Exec("UPDATE event_outbox SET created_at = ? WHERE topic = ?",
		created, events.TopicSaleCompleted).Error)

	req := dataRequest(metricifacev1.GroupType_GROUP_TYPE_SUMMARY, "2026-12-01", "2026-12-01", nil, "metrics/sales")
	resp, err := f.an.MetricData(f.ctx, connect.NewRequest(req))
	require.NoError(t, err)
	require.Equal(t, created.Unix(), resp.Msg.AsOfUnix, "the sale is not in the figures yet")
	require.Equal(t, int64(0), resp.Msg.MetricDatas[0].GetSalesSummary().GetRevenue())

	before := time.Now().Unix()
	f.fold(t)
	resp, err = f.an.MetricData(f.ctx, connect.NewRequest(req))
	require.NoError(t, err)
	require.GreaterOrEqual(t, resp.Msg.AsOfUnix, before, "nothing waiting: as of now")
	require.Equal(t, int64(2000), resp.Msg.MetricDatas[0].GetSalesSummary().GetRevenue())
}

// A lot's cost corrected after it was sold: the sale report recomputes the cost of goods of every sale of it, on the
// sales' own days.
func TestSaleReport_ALotCostCorrectionRecomputesTheSalesOfIt(t *testing.T) {
	t.Parallel()
	f := newReportFixture(t)
	f.sell(t, f.ctx, f.productA, 2, at("2026-12-01", 10, 0))
	f.sell(t, f.ctx, f.productB, 1, at("2026-12-01", 11, 0))
	f.fold(t)
	cogs := func() int64 {
		t.Helper()
		resp, err := f.an.MetricData(f.ctx, connect.NewRequest(dataRequest(metricifacev1.GroupType_GROUP_TYPE_SUMMARY,
			"2026-12-01", "2026-12-01", nil, "metrics/sales")))
		require.NoError(t, err)
		return resp.Msg.MetricDatas[0].GetSalesSummary().GetCogs()
	}
	require.Equal(t, int64(3*500), cogs())

	id := f.correctLotCost(t, f.lotA, 800)
	_, err := f.reg.Apply(f.ctx, f.db, salesvc.ReportSubscriber, id)
	require.NoError(t, err)
	require.Equal(t, int64(2*800+500), cogs(), "A's two units now cost 800 each; B's lot is untouched")
}

// correctLotCost sets a lot's cost as UpdateBatch does (the new cost and its event in one transaction) and returns the
// event's outbox id.
func (f *reportFixture) correctLotCost(t *testing.T, lot string, cost int64) int64 {
	t.Helper()
	var id int64
	require.NoError(t, f.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Exec("UPDATE batches SET cost_price = ? WHERE id = ?", cost, lot).Error; err != nil {
			return err
		}
		var err error
		id, err = events.Enqueue(tx, events.TopicBatchCostChanged, events.BatchCostChanged{BatchID: lot})
		return err
	}))
	return id
}

// countStatements counts, from now on, the statements f.db executes that start with each prefix.
func (f *reportFixture) countStatements(t *testing.T, prefixes ...string) func() map[string]int {
	t.Helper()
	var mu sync.Mutex
	counts := map[string]int{}
	for _, p := range prefixes {
		counts[p] = 0
	}
	require.NoError(t, f.db.Callback().Raw().After("gorm:raw").Register("test:count_statements", func(d *gorm.DB) {
		sql := strings.TrimSpace(d.Statement.SQL.String())
		mu.Lock()
		defer mu.Unlock()
		for _, p := range prefixes {
			if strings.HasPrefix(sql, p) {
				counts[p]++
			}
		}
	}))
	return func() map[string]int {
		mu.Lock()
		defer mu.Unlock()
		return maps.Clone(counts)
	}
}

// A lot sold many times into a few cells: correcting its cost recomputes each Sales and Product sales cell it touches
// ONCE, not once per sale of it (a cell's recompute sums every sale in it, so a recompute per sale grows with the
// square of a busy cell's sales: 800 sales of one lot in one day held every fold for 60 s on Postgres). The Refunds
// cells hold no cost and are not touched. What lands is what a rebuild computes.
func TestSaleReport_ALotCostCorrectionRecomputesEachCellOnce(t *testing.T) {
	t.Parallel()
	f := newReportFixture(t)
	cashierID := seedCashier(t, f.db, "rpt-lot-cashier@example.com")
	cashier := servicetest.CtxAs(context.Background(), "CASHIER", cashierID)
	const busy = 6
	var first string
	for i := range busy { // one cell: 12-01, the owner, walk-in
		id := f.sell(t, f.ctx, f.productA, 1, at("2026-12-01", 9+i, 0))
		if i == 0 {
			first = id
		}
	}
	f.sell(t, f.ctx, f.productB, 1, at("2026-12-01", 16, 0)) // the same cell, another lot: its cost stays
	f.sell(t, cashier, f.productA, 2, at("2026-12-02", 10, 0))
	theirs := f.sell(t, cashier, f.productA, 1, at("2026-12-02", 11, 0))
	customer := model.Customer{Name: "Bu Rina"} // a Sales cell of its own; the Product sales cell is the cashier's day
	require.NoError(t, f.db.Create(&customer).Error)
	require.NoError(t, f.db.Exec("UPDATE sales SET customer_id = ? WHERE id = ?", customer.ID, theirs).Error)
	f.refund(t, first, at("2026-12-03", 9, 0))
	f.fold(t)

	id := f.correctLotCost(t, f.lotA, 800)
	const (
		salesCells  = "DELETE FROM sale_daily_reports"
		itemCells   = "DELETE FROM sale_item_daily_reports"
		refundCells = "DELETE FROM sale_refund_daily_reports"
	)
	recomputes := f.countStatements(t, salesCells, itemCells, refundCells)
	_, err := f.reg.Apply(f.ctx, f.db, salesvc.ReportSubscriber, id)
	require.NoError(t, err)
	require.Equal(t, map[string]int{salesCells: 4, itemCells: 3, refundCells: 0}, recomputes(),
		"Sales: 12-01 (the owner's 7 sales), 12-02 walk-in and 12-02 Bu Rina (the cashier's), 12-03 (the refund); "+
			"Product sales: 12-01, 12-02 and 12-03; each recomputed once")

	walkIn := mainWarehouseID + " " + f.ownerID + " "
	folded := map[string][]string{}
	for table := range reportColumns {
		folded[table] = f.rows(t, table)
	}
	require.ElementsMatch(t, []string{
		"2026-12-01 " + walkIn + " 15000 5300 7 0 0", // 6 × 800 of the lot + 500 of B's
		"2026-12-02 " + mainWarehouseID + " " + cashierID + "  4000 1600 1 0 0",
		"2026-12-02 " + mainWarehouseID + " " + cashierID + " " + customer.ID + " 2000 800 1 0 0",
		"2026-12-03 " + walkIn + " -2000 -800 -1 0 0",
	}, folded["sale_daily_reports"])
	require.NoError(t, f.db.Transaction(salesvc.RebuildReports))
	require.NoError(t, f.db.Transaction(salesvc.RebuildRefundReports))
	for table := range reportColumns {
		require.Equal(t, folded[table], f.rows(t, table), "%s: the refold wrote the sums a rebuild computes", table)
	}
}
