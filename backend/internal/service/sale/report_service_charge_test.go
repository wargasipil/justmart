package sale_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/service/common"
	salesvc "github.com/justmart/backend/internal/service/sale"
)

// The Sales report counts a restaurant's service charge apart (Analitik's
// "Pendapatan servis", card R3), signed like the revenue it is part of.
// acceptance: RESTO-41
func TestReport_ServiceChargeColumn(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	restaurantShop(t, db, 500, common.CounterFlowPayFirst)
	saleID := cartOf(t, svc, ctx, db, ownerID, "rs-1", 40_000, 1) // 2_000 servis
	_, err := svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{
		SaleId: saleID, PaymentSource: posifacev1.PaymentSource_PAYMENT_SOURCE_NON_CASH}))
	require.NoError(t, err)
	require.NoError(t, salesvc.RebuildReports(db))

	var got struct{ Revenue, ServiceCharge int64 }
	require.NoError(t, db.Raw(`SELECT COALESCE(SUM(revenue), 0) AS revenue, COALESCE(SUM(service_charge), 0) AS service_charge
	  FROM sale_daily_reports`).Scan(&got).Error)
	require.Equal(t, int64(42_000), got.Revenue)
	require.Equal(t, int64(2_000), got.ServiceCharge)
}
