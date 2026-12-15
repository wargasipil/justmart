package warehouse_test

import (
	"context"
	"fmt"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	warehouseifacev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/servicetest"
	warehousesvc "github.com/justmart/backend/internal/service/warehouse"
)

// statsDate is the shop-local date n days from today, stored the way a typed
// YYYY-MM-DD expiry is (UTC midnight of that calendar date).
func statsDate(n int) time.Time {
	d := time.Now().AddDate(0, 0, n)
	return time.Date(d.Year(), d.Month(), d.Day(), 0, 0, 0, 0, time.UTC)
}

type statsFixture struct {
	db      *gorm.DB
	svc     *warehousesvc.WarehouseService
	ownerID string
	mainID  string
	otherID string
	seq     int
}

func newStatsFixture(t *testing.T) *statsFixture {
	t.Helper()
	db, cfg := servicetest.New(t)
	f := &statsFixture{db: db, svc: warehousesvc.NewWarehouseService(db), ownerID: servicetest.EnsureOwner(t, db, cfg)}
	var main model.Warehouse
	require.NoError(t, db.Where("is_default = ?", true).First(&main).Error)
	f.mainID = main.ID
	other := model.Warehouse{Code: "W2", Name: "Gudang Dua", Active: true}
	require.NoError(t, db.Create(&other).Error)
	f.otherID = other.ID
	return f
}

func (f *statsFixture) product(t *testing.T, active bool) string {
	t.Helper()
	f.seq++
	p := model.Product{SKU: fmt.Sprintf("WS-%d", f.seq), Name: fmt.Sprintf("Stats %d", f.seq), Unit: "pcs", UnitPrice: 1000, Active: true}
	require.NoError(t, f.db.Create(&p).Error)
	if !active { // Active has a DB default of true, so a false zero value is not inserted
		require.NoError(t, f.db.Model(&p).Update("active", false).Error)
	}
	return p.ID
}

func (f *statsFixture) lot(t *testing.T, productID string, expiryInDays int, cost int64) string {
	t.Helper()
	f.seq++
	b := model.Batch{ProductID: productID, BatchNumber: fmt.Sprintf("L-%d", f.seq), ExpiryDate: statsDate(expiryInDays), CostPrice: cost, ReceivedAt: statsDate(-30)}
	require.NoError(t, f.db.Create(&b).Error)
	return b.ID
}

func (f *statsFixture) move(t *testing.T, batchID, warehouseID string, qty int32) {
	t.Helper()
	typ := "PURCHASE"
	if qty < 0 {
		typ = "SALE"
	}
	mv := model.StockMovement{BatchID: batchID, Qty: qty, Type: typ, UserID: f.ownerID, WarehouseID: warehouseID}
	require.NoError(t, f.db.Create(&mv).Error)
}

// acceptance: WAREHOUSE-1, WAREHOUSE-2
func TestListWarehouseStats_PerWarehouseFigures(t *testing.T) {
	t.Parallel()
	f := newStatsFixture(t)

	// P1: a good lot in MAIN, an expired lot split between MAIN and W2.
	p1 := f.product(t, true)
	l1 := f.lot(t, p1, 200, 100)
	l2 := f.lot(t, p1, -5, 200)
	f.move(t, l1, f.mainID, 50)
	f.move(t, l2, f.mainID, 3)
	f.move(t, l2, f.otherID, 20)
	// P2: lot expiring in 30 days, sold out in MAIN, 8 left in W2.
	p2 := f.product(t, true)
	l3 := f.lot(t, p2, 30, 1000)
	f.move(t, l3, f.mainID, 5)
	f.move(t, l3, f.mainID, -5)
	f.move(t, l3, f.otherID, 8)
	// P3: active, never stocked anywhere.
	f.product(t, true)
	// P4: archived, 4 in MAIN on a lot expiring today.
	p4 := f.product(t, false)
	l4 := f.lot(t, p4, 0, 10)
	f.move(t, l4, f.mainID, 4)

	resp, err := f.svc.ListWarehouseStats(servicetest.OwnerCtx(context.Background(), f.ownerID),
		connect.NewRequest(&warehouseifacev1.ListWarehouseStatsRequest{WarehouseIds: []string{f.mainID, f.otherID}}))
	require.NoError(t, err)
	require.Len(t, resp.Msg.Stats, 2)

	main, other := resp.Msg.Stats[0], resp.Msg.Stats[1]
	require.Equal(t, f.mainID, main.WarehouseId)
	require.Equal(t, int32(2), main.ProductCount, "P1 and archived P4 have stock; sold-out P2 does not")
	require.Equal(t, int64(50*100+3*200+4*10), main.StockValue)
	require.Equal(t, int32(1), main.ExpiringSoonCount, "the lot expiring today; the sold-out lot does not count")
	require.Equal(t, int32(1), main.ExpiredCount)
	// Threshold 10, rule of ListLowStock: active products at or below it here,
	// zero and never-stocked included, archived excluded -> P2 (0) + P3 (none).
	require.Equal(t, int32(2), main.LowStockCount)

	require.Equal(t, f.otherID, other.WarehouseId)
	require.Equal(t, int32(2), other.ProductCount)
	require.Equal(t, int64(20*200+8*1000), other.StockValue)
	require.Equal(t, int32(1), other.ExpiringSoonCount)
	require.Equal(t, int32(1), other.ExpiredCount)
	require.Equal(t, int32(2), other.LowStockCount, "P2 (8 <= 10) + P3; P1 has 20")
}

// acceptance: WAREHOUSE-3
func TestListWarehouseStats_IdsDedupedUnknownSkippedEmptyNothing(t *testing.T) {
	t.Parallel()
	f := newStatsFixture(t)
	ctx := servicetest.OwnerCtx(context.Background(), f.ownerID)

	// An archived warehouse still gets its row; an unknown id gets none.
	require.NoError(t, f.db.Model(&model.Warehouse{}).Where("id = ?", f.otherID).Update("active", false).Error)
	resp, err := f.svc.ListWarehouseStats(ctx, connect.NewRequest(&warehouseifacev1.ListWarehouseStatsRequest{
		WarehouseIds: []string{f.otherID, f.otherID, "00000000-0000-0000-0000-00000000dead", f.mainID, ""},
	}))
	require.NoError(t, err)
	require.Len(t, resp.Msg.Stats, 2)
	require.Equal(t, f.otherID, resp.Msg.Stats[0].WarehouseId)
	require.Equal(t, f.mainID, resp.Msg.Stats[1].WarehouseId)
	require.Zero(t, resp.Msg.Stats[0].StockValue)

	empty, err := f.svc.ListWarehouseStats(ctx, connect.NewRequest(&warehouseifacev1.ListWarehouseStatsRequest{}))
	require.NoError(t, err)
	require.Empty(t, empty.Msg.Stats)
}

// acceptance: WAREHOUSE-4
func TestListWarehouseStats_ManagersOnly(t *testing.T) {
	t.Parallel()
	p, ok := auth.BuildPolicy()["/warehouse_iface.v1.WarehouseService/ListWarehouseStats"]
	require.True(t, ok)
	require.False(t, p.Public)
	require.Len(t, p.AllowedRoles, 2)
	require.Contains(t, p.AllowedRoles, "OWNER")
	require.Contains(t, p.AllowedRoles, "PHARMACIST")
}
