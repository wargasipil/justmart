package stock_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"github.com/justmart/backend/internal/model"
	stocksvc "github.com/justmart/backend/internal/service/stock"
)

// acceptance: UPG-11
func TestStockCatchUp_AnOlderBuildsLedgerRowsReachTheStockReport(t *testing.T) {
	t.Parallel()
	f := newStockFixture(t)
	product := seedProduct(t, f.db)
	lot := f.lot(t, product, 500, "2099-12-31")
	hourAgo := time.Now().Add(-time.Hour)
	f.move(t, lot, 10, hourAgo)
	_, err := stocksvc.EnsureReports(f.ctx, f.db)
	require.NoError(t, err)
	f.fold(t)
	before := f.rows(t)

	// Nothing after the mark: the ledger is left alone.
	var res stocksvc.CatchUpResult
	require.NoError(t, f.db.Transaction(func(tx *gorm.DB) error {
		res, err = stocksvc.CatchUp(tx, time.Now().Add(-time.Minute))
		return err
	}))
	require.False(t, res.Any())
	require.False(t, res.LedgerRebuilt)

	// An older build sells 3 units: a ledger row with no stock_moved event (hooks off = no outbox row).
	require.NoError(t, f.db.Session(&gorm.Session{SkipHooks: true}).Create(&model.StockMovement{BatchID: lot, Qty: -3,
		Type: "ADJUSTMENT", Reason: "older build", UserID: f.ownerID, WarehouseID: mainWarehouseID, CreatedAt: time.Now()}).Error)
	require.Equal(t, before, f.rows(t), "nothing announced it")

	require.NoError(t, f.db.Transaction(func(tx *gorm.DB) error {
		res, err = stocksvc.CatchUp(tx, time.Now().Add(-time.Minute))
		return err
	}))
	require.Equal(t, 1, res.Movements)
	require.True(t, res.LedgerRebuilt)
	var report, ledger int64
	require.NoError(t, f.db.Raw("SELECT COALESCE(SUM(qty), 0) FROM stock_daily_reports").Scan(&report).Error)
	require.NoError(t, f.db.Raw("SELECT COALESCE(SUM(qty), 0) FROM stock_movements").Scan(&ledger).Error)
	require.Equal(t, int64(7), ledger)
	require.Equal(t, ledger, report)

	// Run again (a second boot before the mark moved): the same rows, nothing doubled.
	after := f.rows(t)
	require.NoError(t, f.db.Transaction(func(tx *gorm.DB) error {
		_, err = stocksvc.CatchUp(tx, time.Now().Add(-time.Minute))
		return err
	}))
	require.Equal(t, after, f.rows(t))
}
