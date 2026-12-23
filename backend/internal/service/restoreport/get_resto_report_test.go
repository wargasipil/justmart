package restoreport_test

import (
	"github.com/justmart/backend/internal/errs"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

const (
	dineIn   = posifacev1.OrderType_ORDER_TYPE_DINE_IN
	takeaway = posifacev1.OrderType_ORDER_TYPE_TAKEAWAY
	ojol     = posifacev1.OrderType_ORDER_TYPE_OJOL
)

// at is today at hh:mm, local.
func at(hh, mm int) time.Time {
	n := time.Now()
	return time.Date(n.Year(), n.Month(), n.Day(), hh, mm, 0, 0, time.Local)
}

// acceptance: RESTO-112
func TestGetRestoReport_PerMenuFoodCostAgainstCategoryTarget(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kopi := e.category(t, "Kopi", 2500)
	makanan := e.category(t, "Makanan", 3500)
	es := e.dish(t, "Es Kopi Susu", kopi, 22_000, 5_000)      // 22.7%
	ayam := e.dish(t, "Ayam Geprek", makanan, 27_000, 10_260) // 38%
	e.order(t, orderOpt{kind: dineIn}, dishQty{es, 2}, dishQty{ayam, 1})
	e.order(t, orderOpt{kind: takeaway}, dishQty{es, 1})

	r := e.report(t, posifacev1.RestoReportView_RESTO_REPORT_VIEW_MENU)
	require.Len(t, r.Rows, 2)
	require.Equal(t, es, r.Rows[0].Key, "highest sales first")
	a := r.Rows[0]
	require.Equal(t, "Es Kopi Susu", a.Name)
	require.Equal(t, "Kopi", a.Group)
	require.Equal(t, int64(3), a.Figures.Portions)
	require.Equal(t, int64(2), a.Figures.Orders)
	require.Equal(t, int64(66_000), a.Figures.Sales)
	require.Equal(t, int64(15_000), a.Figures.Hpp, "HPP = what the lot cost")
	require.Equal(t, int64(51_000), a.Figures.GrossProfit)
	require.Equal(t, int32(2273), a.Figures.FoodCostBp)
	require.Equal(t, int32(2500), a.Figures.TargetBp, "the category's target")
	b := rowOf(r.Rows, ayam)
	require.Equal(t, int32(3800), b.Figures.FoodCostBp)
	require.Equal(t, int32(3500), b.Figures.TargetBp)
	require.Greater(t, b.Figures.FoodCostBp, b.Figures.TargetBp, "above its target: the screen turns it amber")

	require.Equal(t, int64(2), r.Total.Orders)
	require.Equal(t, int64(93_000), r.Total.Sales)
	require.Equal(t, int64(25_260), r.Total.Hpp)
	require.Equal(t, int64(93_000-25_260), r.Total.GrossProfit)
	// The total's target is the dishes' targets weighted by their sales.
	require.Equal(t, int32((2500*66_000+3500*27_000+93_000/2)/93_000), r.Total.TargetBp)

	cats := e.report(t, posifacev1.RestoReportView_RESTO_REPORT_VIEW_CATEGORY)
	require.Equal(t, []string{"Kopi", "Makanan"}, []string{cats.Rows[0].Name, cats.Rows[1].Name})
	require.Equal(t, int64(66_000), cats.Rows[0].Figures.Sales)
	require.Equal(t, int32(2500), cats.Rows[0].Figures.TargetBp)
}

// acceptance: RESTO-113
func TestGetRestoReport_RefundTakenBackOnItsOwnDay(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	es := e.dish(t, "Es Teh", "", 8_000, 1_000)
	yesterday := time.Now().AddDate(0, 0, -1)
	s := e.order(t, orderOpt{kind: takeaway, at: yesterday}, dishQty{es, 2})
	_, err := e.sales.RefundSale(e.ctx, connect.NewRequest(&posifacev1.RefundSaleRequest{SaleId: s.Id, Reason: "salah", Restock: false}))
	require.NoError(t, err)

	r := e.report(t, posifacev1.RestoReportView_RESTO_REPORT_VIEW_MENU)
	require.Len(t, r.Rows, 1)
	require.Equal(t, int64(-16_000), r.Rows[0].Figures.Sales, "today takes back yesterday's order")
	require.Equal(t, int64(-1), r.Total.Orders)

	// Yesterday keeps its order.
	from, to := today()
	y, err := e.svc.GetRestoReport(e.ctx, connect.NewRequest(&posifacev1.GetRestoReportRequest{FromUnix: from - 86400, ToUnix: to - 86400}))
	require.NoError(t, err)
	require.Equal(t, int64(16_000), y.Msg.Total.Sales)
}

// acceptance: RESTO-114
func TestGetRestoReport_PerHourTypeChannelWaiter(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	nasi := e.dish(t, "Nasi Goreng", "", 32_000, 9_600)
	gf := e.channel(t, "GoFood", 2000)
	andi := e.user(t, "WAITER", "Andi")
	meja := e.table(t, "Meja 4")
	e.order(t, orderOpt{kind: dineIn, table: meja, waiter: andi, at: at(12, 15)}, dishQty{nasi, 2})
	e.order(t, orderOpt{kind: takeaway, at: at(12, 40)}, dishQty{nasi, 1})
	e.order(t, orderOpt{channel: gf, at: at(19, 5)}, dishQty{nasi, 1})

	hours := e.report(t, posifacev1.RestoReportView_RESTO_REPORT_VIEW_HOUR)
	require.Len(t, hours.Rows, 24)
	require.Equal(t, int64(96_000), rowOf(hours.Rows, "12").Figures.Sales)
	require.Equal(t, int64(2), rowOf(hours.Rows, "12").Figures.Orders)
	require.Equal(t, int64(32_000), rowOf(hours.Rows, "19").Figures.Sales)
	require.Zero(t, rowOf(hours.Rows, "08").Figures.Sales)

	types := e.report(t, posifacev1.RestoReportView_RESTO_REPORT_VIEW_ORDER_TYPE)
	require.Equal(t, []string{"DINE_IN", "TAKEAWAY", "OJOL"}, []string{types.Rows[0].Key, types.Rows[1].Key, types.Rows[2].Key})

	ch := e.report(t, posifacev1.RestoReportView_RESTO_REPORT_VIEW_CHANNEL)
	kasir, gofood := rowOf(ch.Rows, ""), rowOf(ch.Rows, gf)
	require.Equal(t, int64(96_000), kasir.Figures.Sales, "orders taken in the shop")
	require.Zero(t, kasir.Figures.Commission)
	require.Equal(t, "GoFood", gofood.Name)
	require.Equal(t, int64(6_400), gofood.Figures.Commission, "20% to the platform")
	require.Equal(t, int64(32_000-9_600-6_400), gofood.Figures.GrossProfit, "sales - HPP - commission")
	require.Equal(t, int32(3000), gofood.Figures.FoodCostBp)

	people := e.report(t, posifacev1.RestoReportView_RESTO_REPORT_VIEW_WAITER)
	require.Equal(t, "Andi", rowOf(people.Rows, andi).Name)
	require.Equal(t, int64(64_000), rowOf(people.Rows, andi).Figures.Sales)
	owner := rowOf(people.Rows, e.ownerID)
	require.NotNil(t, owner, "a counter order counts for its Kasir")
	require.Equal(t, int64(2), owner.Figures.Orders)
}

// acceptance: RESTO-115
func TestGetRestoReport_RangeChecked(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	from, _ := today()
	// Typed (card E5): the field and the rule it broke.
	want := [][2]string{{"from_unix", "required"}, {"to_unix", "not_before_start"}, {"period", "max_days"}}
	for i, r := range [][2]int64{{0, from}, {from, from}, {from, from + 400*86400}} {
		_, err := e.svc.GetRestoReport(e.ctx, connect.NewRequest(&posifacev1.GetRestoReportRequest{FromUnix: r[0], ToUnix: r[1]}))
		require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err))
		require.Equal(t, "resto_report.bad_range", tokenOf(err))
		f := errs.CommonOf(err).GetInvalidField()
		require.Equal(t, want[i][0], f.GetField())
		require.Equal(t, want[i][1], f.GetRule())
	}
}
