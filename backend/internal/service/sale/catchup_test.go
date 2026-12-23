package sale_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	financepb "github.com/justmart/backend/gen/finance_iface/v1"
	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/catchup"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/finance"
	salesvc "github.com/justmart/backend/internal/service/sale"
	"github.com/justmart/backend/internal/service/stock"
)

// catchUpShop is a shop with the three event-fed subscribers (sale report, stock report, Keuangan) on one registry and
// a cash takings account for MAIN.
type catchUpShop struct {
	svc     *salesvc.SaleService
	ctx     context.Context
	db      *gorm.DB
	reg     *events.Registry
	product string
	lot     string
	kas     string
}

// subscribersOf mirrors the bus's subscriptions for the topics a catch-up announces.
var catchUpSubscribers = map[string][]string{
	events.TopicSaleCompleted:        {salesvc.ReportSubscriber, finance.SubscriberName},
	events.TopicSaleRefunded:         {salesvc.ReportSubscriber, finance.SubscriberName},
	events.TopicBatchCostChanged:     {salesvc.ReportSubscriber},
	events.TopicStockMoved:           {stock.ReportSubscriber},
	events.TopicPurchaseOrderChanged: {stock.ReportSubscriber},
}

func newCatchUpShop(t *testing.T) *catchUpShop {
	t.Helper()
	svc, ctx, db, ownerID := newSaleSvc(t)
	fin := finance.NewFinanceService(db)
	reg := events.NewRegistry()
	salesvc.NewSaleAnalytic(db).RegisterEventHandlers(reg)
	stock.NewStockAnalytic(db).RegisterEventHandlers(reg)
	fin.RegisterEventHandlers(reg)
	acc, err := fin.CreateAccount(ctx, connect.NewRequest(&financepb.CreateAccountRequest{
		Type: financepb.AccountType_ACCOUNT_TYPE_CASH, Name: "Kas toko"}))
	require.NoError(t, err)
	require.NoError(t, db.Exec("UPDATE warehouses SET cash_account_id = ? WHERE id = ?", acc.Msg.Account.Id, mainWarehouseID).Error)
	s := &catchUpShop{svc: svc, ctx: ctx, db: db, reg: reg, kas: acc.Msg.Account.Id}
	s.product = seedProduct(t, db, "cu-1", "Paracetamol", 2000)
	s.lot = seedStock(t, db, s.product, ownerID, 100)
	return s
}

// drain applies every outbox row to every subscriber of its topic, oldest first (what the bus does once it runs).
func (s *catchUpShop) drain(t *testing.T) {
	t.Helper()
	var rows []events.Outbox
	require.NoError(t, s.db.Order("id").Find(&rows).Error)
	for _, r := range rows {
		for _, sub := range catchUpSubscribers[r.Topic] {
			_, err := s.reg.Apply(s.ctx, s.db, sub, r.ID)
			require.NoError(t, err)
		}
	}
}

// sell completes a cash sale of qty units through the real RPC.
func (s *catchUpShop) sell(t *testing.T, qty int32) string {
	t.Helper()
	id := startDraft(t, s.svc, s.ctx)
	completeOne(t, s.svc, s.ctx, s.product, id, qty, 1_000_000)
	return id
}

func (s *catchUpShop) refund(t *testing.T, id string) {
	t.Helper()
	_, err := s.svc.RefundSale(s.ctx, connect.NewRequest(&posifacev1.RefundSaleRequest{SaleId: id, Reason: "test", Restock: true}))
	require.NoError(t, err)
}

// asOlderBuild runs do, then removes every outbox row it wrote and the settled amount a v2 sale gets: what the same
// work leaves behind on a build without the event bus (v1.7.0).
func (s *catchUpShop) asOlderBuild(t *testing.T, do func()) {
	t.Helper()
	var last int64
	require.NoError(t, s.db.Model(&events.Outbox{}).Select("COALESCE(MAX(id), 0)").Scan(&last).Error)
	do()
	require.NoError(t, s.db.Where("id > ?", last).Delete(&events.Outbox{}).Error)
}

// pastEverything moves every timestamp the bus and the boot left an hour back, so what happens next is clearly
// after the mark (a real revert takes minutes, not milliseconds).
func (s *catchUpShop) pastEverything(t *testing.T) {
	t.Helper()
	hourAgo := time.Now().Add(-time.Hour)
	for _, q := range []string{
		"UPDATE event_outbox SET created_at = ?",
		"UPDATE analytic_report_builds SET built_at = ?",
		"UPDATE sales SET completed_at = ? WHERE completed_at IS NOT NULL",
		"UPDATE stock_movements SET created_at = ?",
		"UPDATE batches SET updated_at = ?",
		"UPDATE purchase_orders SET updated_at = ?",
	} {
		require.NoError(t, s.db.Exec(q, hourAgo).Error)
	}
	require.NoError(t, common.SetEventsCaughtUpAt(s.ctx, s.db, hourAgo))
}

func (s *catchUpShop) entries(t *testing.T, kind string) (n int64, sum int64) {
	t.Helper()
	require.NoError(t, s.db.Model(&model.FinancialAccountEntry{}).Where("account_id = ? AND kind = ?", s.kas, kind).
		Count(&n).Error)
	require.NoError(t, s.db.Model(&model.FinancialAccountEntry{}).Where("account_id = ? AND kind = ?", s.kas, kind).
		Select("COALESCE(SUM(amount), 0)").Scan(&sum).Error)
	return n, sum
}

func (s *catchUpShop) sum(t *testing.T, sql string) int64 {
	t.Helper()
	var n int64
	require.NoError(t, s.db.Raw(sql).Scan(&n).Error)
	return n
}

func (s *catchUpShop) boot(t *testing.T) catchup.Result {
	t.Helper()
	_, err := salesvc.EnsureReports(s.ctx, s.db)
	require.NoError(t, err)
	_, err = stock.EnsureReports(s.ctx, s.db)
	require.NoError(t, err)
	res, err := catchup.Run(s.ctx, s.db)
	require.NoError(t, err)
	return res
}

// acceptance: UPG-9
func TestCatchUp_WhatAnOlderBuildSoldReachesReportsAndKeuangan(t *testing.T) {
	t.Parallel()
	s := newCatchUpShop(t)

	// v2 runs: one sale, the boot builds the reports, the bus folds everything.
	s1 := s.sell(t, 2) // 4 000
	first := s.boot(t)
	require.False(t, first.Any(), "a first boot finds nothing an older build wrote")
	s.drain(t)
	s.pastEverything(t)

	// Back on the older build: a new sale, a sale refunded the same day, and v2's sale refunded.
	var s2, s3 string
	s.asOlderBuild(t, func() {
		s2 = s.sell(t, 3) // 6 000
		s3 = s.sell(t, 1) // 2 000
		s.refund(t, s3)
		s.refund(t, s1)
	})
	require.NoError(t, s.db.Exec("UPDATE sales SET settled_amount = 0 WHERE id IN ?", []string{s2, s3}).Error)
	require.Equal(t, int64(4_000), s.sum(t, "SELECT COALESCE(SUM(revenue), 0) FROM sale_daily_reports"),
		"before the catch-up only v2's sale is in the report")
	require.Zero(t, s.sum(t, "SELECT COUNT(*) FROM sale_refund_daily_reports"))

	// Forward to v2 again: the boot announces what the older build did, the bus folds it.
	res := s.boot(t)
	require.Equal(t, 2, res.Sale.Sales)
	require.Equal(t, 2, res.Sale.Refunds)
	require.True(t, res.Stock.LedgerRebuilt)
	s.drain(t)

	// Analitik: three sales, two of them refunded (a refund takes the sale back on its own day, so what is left is
	// s2: one sale, 6 000); two refunds worth 6 000; the stock report equals the ledger.
	require.Equal(t, int64(1), s.sum(t, "SELECT COALESCE(SUM(sales_count), 0) FROM sale_daily_reports"))
	require.Equal(t, int64(6_000), s.sum(t, "SELECT COALESCE(SUM(revenue), 0) FROM sale_daily_reports"))
	require.Equal(t, int64(3), s.sum(t, "SELECT COALESCE(SUM(qty_sold), 0) FROM sale_item_daily_reports"))
	require.Equal(t, int64(2), s.sum(t, "SELECT COALESCE(SUM(refund_count), 0) FROM sale_refund_daily_reports"))
	require.Equal(t, int64(6_000), s.sum(t, "SELECT COALESCE(SUM(refund_amount), 0) FROM sale_refund_daily_reports"))
	require.Equal(t, s.sum(t, "SELECT COALESCE(SUM(qty), 0) FROM stock_movements"),
		s.sum(t, "SELECT COALESCE(SUM(qty), 0) FROM stock_daily_reports"))
	require.Equal(t, int64(100-2-3-1+1+2), s.sum(t, "SELECT COALESCE(SUM(qty), 0) FROM stock_daily_reports"))

	// Keuangan: every sale and refund posted once into the takings account.
	n, sum := s.entries(t, "SALE")
	require.Equal(t, int64(3), n)
	require.Equal(t, int64(12_000), sum)
	n, sum = s.entries(t, "SALE_REFUND")
	require.Equal(t, int64(2), n)
	require.Equal(t, int64(-6_000), sum)
	var balance int64
	require.NoError(t, s.db.Model(&model.FinancialAccount{}).Where("id = ?", s.kas).Select("balance").Scan(&balance).Error)
	require.Equal(t, int64(6_000), balance)
	require.Equal(t, int64(6_000), s.sum(t, "SELECT settled_amount FROM sales WHERE id = '"+s2+"'"),
		"an older build's sale is paid at the till, as migration 00072 says of every older sale")

	// The next boot finds nothing; announcing everything again (a crash between commit and fold, a second
	// older-build window) doubles nothing.
	again := s.boot(t)
	require.False(t, again.Any())
	require.NoError(t, s.db.Transaction(func(tx *gorm.DB) error {
		_, err := salesvc.CatchUp(tx, time.Now().Add(-48*time.Hour))
		return err
	}))
	s.drain(t)
	require.Equal(t, int64(1), s.sum(t, "SELECT COALESCE(SUM(sales_count), 0) FROM sale_daily_reports"))
	require.Equal(t, int64(6_000), s.sum(t, "SELECT COALESCE(SUM(revenue), 0) FROM sale_daily_reports"))
	require.Equal(t, int64(2), s.sum(t, "SELECT COALESCE(SUM(refund_count), 0) FROM sale_refund_daily_reports"))
	n, sum = s.entries(t, "SALE")
	require.Equal(t, int64(3), n)
	require.Equal(t, int64(12_000), sum)
	n, _ = s.entries(t, "SALE_REFUND")
	require.Equal(t, int64(2), n)
}

// acceptance: UPG-10
func TestCatchUp_NothingAfterTheMarkAnnouncesNothing(t *testing.T) {
	t.Parallel()
	s := newCatchUpShop(t)
	s.sell(t, 1)
	s.boot(t)
	s.drain(t)
	var before int64
	require.NoError(t, s.db.Model(&events.Outbox{}).Count(&before).Error)

	// v2 keeps selling (events written as it goes), then boots again: nothing to catch up.
	s.sell(t, 1)
	res := s.boot(t)
	require.False(t, res.Any(), "a sale with its own event is never announced again: %+v", res)
	var after int64
	require.NoError(t, s.db.Model(&events.Outbox{}).Count(&after).Error)
	require.Equal(t, before+2, after, "only the new sale's own events (sale_completed + stock_moved)")

	mark, err := catchup.Mark(s.ctx, s.db)
	require.NoError(t, err)
	require.WithinDuration(t, time.Now(), mark, time.Minute, "every boot moves the mark")
}
