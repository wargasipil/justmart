package sale_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/service/servicetest"
)

// acceptance: DASH-1
func TestGetMyPerformance_HourlyBucketsOwnSales(t *testing.T) {
	t.Parallel()
	svc, ownerCtx, db, ownerID := newSaleSvc(t)
	productID := seedProduct(t, db, "mph-sku", "Paracetamol", 2000)
	seedStock(t, db, productID, ownerID, 100)

	// Another person's sale is never counted.
	ownerSale := startDraft(t, svc, ownerCtx)
	completeOne(t, svc, ownerCtx, productID, ownerSale, 4, 10000)

	cashierID := seedCashier(t, db, "mph-cashier@x.test")
	cashierCtx := servicetest.CtxAs(context.Background(), "CASHIER", cashierID)
	s1 := startDraft(t, svc, cashierCtx)
	completeOne(t, svc, cashierCtx, productID, s1, 3, 10000)
	s2 := startDraft(t, svc, cashierCtx)
	completeOne(t, svc, cashierCtx, productID, s2, 2, 10000)

	now := time.Now()
	dayStart := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.Local)
	resp, err := svc.GetMyPerformance(cashierCtx, connect.NewRequest(&posifacev1.GetMyPerformanceRequest{
		FromUnix:    dayStart.Unix(),
		ToUnix:      dayStart.AddDate(0, 0, 1).Unix(),
		Granularity: posifacev1.PerformanceGranularity_PERFORMANCE_GRANULARITY_HOUR,
	}))
	require.NoError(t, err)
	require.Len(t, resp.Msg.Buckets, 24)
	require.Equal(t, dayStart.Format("2006-01-02T15"), resp.Msg.Buckets[0].DayKey)

	// Both sales sit in the hour they completed (they ran a moment ago, so
	// the current hour, or the one before when the test crossed an hour).
	var hit *posifacev1.PerformanceBucket
	for _, b := range resp.Msg.Buckets {
		if b.SalesCount > 0 {
			require.Nil(t, hit, "the sales landed in more than one hour")
			hit = b
		}
	}
	require.NotNil(t, hit)
	require.Contains(t, []string{now.Format("2006-01-02T15"), now.Add(-time.Hour).Format("2006-01-02T15")}, hit.DayKey)
	require.Equal(t, int64(2), hit.SalesCount)
	require.Equal(t, int64(10000), hit.Revenue)
	require.Equal(t, int64(5), hit.ItemsSold)
	require.Equal(t, int64(10000), resp.Msg.TotalRevenue)
	require.Equal(t, int64(2), resp.Msg.TotalSalesCount)
	require.Equal(t, int64(5), resp.Msg.TotalItemsSold)
}

// acceptance: DASH-2
func TestGetMyPerformance_HourlyRangeCutToAMonth(t *testing.T) {
	t.Parallel()
	svc, _, db, _ := newSaleSvc(t)
	cashierID := seedCashier(t, db, "mph-long@x.test")
	cashierCtx := servicetest.CtxAs(context.Background(), "CASHIER", cashierID)

	to := time.Date(2026, 3, 1, 0, 0, 0, 0, time.Local)
	resp, err := svc.GetMyPerformance(cashierCtx, connect.NewRequest(&posifacev1.GetMyPerformanceRequest{
		FromUnix:    to.AddDate(0, 0, -90).Unix(),
		ToUnix:      to.Unix(),
		Granularity: posifacev1.PerformanceGranularity_PERFORMANCE_GRANULARITY_HOUR,
	}))
	require.NoError(t, err)
	require.Len(t, resp.Msg.Buckets, 31*24)
	require.Equal(t, to.Add(-31*24*time.Hour).Format("2006-01-02T15"), resp.Msg.Buckets[0].DayKey)
	require.Equal(t, int64(0), resp.Msg.TotalSalesCount)
}
