package stock_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/servicetest"
	stocksvc "github.com/justmart/backend/internal/service/stock"
)

// ledgerFixture seeds one lot's history across two warehouses at explicit,
// increasing created_at instants (relative to now) so the running balance has
// a known order:
//
//	t1 MAIN  +10 PURCHASE            -> 10
//	t2 lot2 in MAIN +100 (other lot, must not leak into lot1's balance)
//	t3 MAIN  -4  TRANSFER_OUT (trf)  -> 6     W2 +4 TRANSFER_IN (trf) -> 4
//	t4 MAIN  -3  SALE                -> 3
//	t5 MAIN  -1  WRITE_OFF EXPIRED   -> 2
type ledgerFixture struct {
	db                        *gorm.DB
	svc                       *stocksvc.StockService
	ctx                       context.Context
	ownerID, mainID, otherID  string
	productID, lot1, transfer string
}

func newLedgerFixture(t *testing.T) *ledgerFixture {
	t.Helper()
	db, cfg := servicetest.New(t)
	f := &ledgerFixture{db: db, svc: stocksvc.NewStockService(db)}
	f.ownerID = servicetest.EnsureOwner(t, db, cfg)
	f.ctx = servicetest.OwnerCtx(context.Background(), f.ownerID)
	var main model.Warehouse
	require.NoError(t, db.Where("is_default = ?", true).First(&main).Error)
	f.mainID = main.ID
	other := model.Warehouse{Code: "W2", Name: "Gudang Dua", Active: true}
	require.NoError(t, db.Create(&other).Error)
	f.otherID = other.ID

	f.productID = seedProduct(t, db)
	f.lot1 = seedBatch(t, db, f.productID)
	lot2 := seedBatch(t, db, f.productID)
	trf := model.StockTransfer{FromWarehouseID: f.mainID, ToWarehouseID: f.otherID, CreatedBy: f.ownerID}
	require.NoError(t, db.Create(&trf).Error)
	f.transfer = trf.ID

	base := time.Now().Add(-time.Hour)
	at := func(min int) time.Time { return base.Add(time.Duration(min) * time.Minute) }
	kind := "EXPIRED"
	for _, mv := range []model.StockMovement{
		{BatchID: f.lot1, Qty: 10, Type: "PURCHASE", WarehouseID: f.mainID, CreatedAt: at(1)},
		{BatchID: lot2, Qty: 100, Type: "PURCHASE", WarehouseID: f.mainID, CreatedAt: at(2)},
		{BatchID: f.lot1, Qty: -4, Type: "TRANSFER_OUT", WarehouseID: f.mainID, TransferID: &f.transfer, CreatedAt: at(3)},
		{BatchID: f.lot1, Qty: 4, Type: "TRANSFER_IN", WarehouseID: f.otherID, TransferID: &f.transfer, CreatedAt: at(3)},
		{BatchID: f.lot1, Qty: -3, Type: "SALE", WarehouseID: f.mainID, CreatedAt: at(4)},
		{BatchID: f.lot1, Qty: -1, Type: "WRITE_OFF", WarehouseID: f.mainID, WriteOffKind: &kind, CreatedAt: at(5)},
	} {
		mv.UserID = f.ownerID
		require.NoError(t, db.Create(&mv).Error)
	}
	return f
}

// acceptance: STOCK-1
func TestListMovements_DisplayFields(t *testing.T) {
	t.Parallel()
	f := newLedgerFixture(t)
	var owner model.User
	require.NoError(t, f.db.First(&owner, "id = ?", f.ownerID).Error)
	require.NoError(t, f.db.Model(&owner).Update("name", "Bu Sari").Error)

	resp, err := f.svc.ListMovements(f.ctx, connect.NewRequest(&inventoryifacev1.ListMovementsRequest{BatchId: f.lot1, Limit: 50}))
	require.NoError(t, err)
	require.Len(t, resp.Msg.Movements, 4) // MAIN only: the TRANSFER_IN sits in W2

	for _, m := range resp.Msg.Movements {
		require.Equal(t, f.productID, m.ProductId)
		require.Equal(t, "Test Product", m.ProductName)
		require.NotEmpty(t, m.ProductSku)
		require.Equal(t, "B-1", m.BatchNumber)
		require.Equal(t, "2099-12-31", m.ExpiryDate)
		require.Equal(t, "tab", m.BaseUnit)
		require.Equal(t, f.mainID, m.WarehouseId)
		require.Equal(t, "Gudang Utama", m.WarehouseName)
		require.Equal(t, "Bu Sari", m.UserName)
	}
	// Newest first: WRITE_OFF (kind), SALE, TRANSFER_OUT (transfer id), PURCHASE.
	ms := resp.Msg.Movements
	require.Equal(t, "EXPIRED", ms[0].WriteOffKind)
	require.Empty(t, ms[0].TransferId)
	require.Empty(t, ms[1].WriteOffKind)
	require.Equal(t, f.transfer, ms[2].TransferId)

	// No name -> the email stands in.
	require.NoError(t, f.db.Model(&owner).Update("name", "").Error)
	resp, err = f.svc.ListMovements(f.ctx, connect.NewRequest(&inventoryifacev1.ListMovementsRequest{BatchId: f.lot1, Limit: 1}))
	require.NoError(t, err)
	require.Equal(t, owner.Email, resp.Msg.Movements[0].UserName)
}

// acceptance: STOCK-2
func TestListMovements_BalanceAfterIsTheLotsRunningStockInThatWarehouse(t *testing.T) {
	t.Parallel()
	f := newLedgerFixture(t)

	resp, err := f.svc.ListMovements(f.ctx, connect.NewRequest(&inventoryifacev1.ListMovementsRequest{BatchId: f.lot1, Limit: 50}))
	require.NoError(t, err)
	var got []int64
	for _, m := range resp.Msg.Movements {
		got = append(got, m.BalanceAfter)
	}
	// Newest first: after the write-off 2, after the sale 3, after the
	// transfer out 6, after the purchase 10. Lot 2's +100 and W2's +4 never leak in.
	require.Equal(t, []int64{2, 3, 6, 10}, got)

	// A later page still counts the whole history before it.
	page, err := f.svc.ListMovements(f.ctx, connect.NewRequest(&inventoryifacev1.ListMovementsRequest{BatchId: f.lot1, Limit: 1, Offset: 2}))
	require.NoError(t, err)
	require.Len(t, page.Msg.Movements, 1)
	require.Equal(t, int64(6), page.Msg.Movements[0].BalanceAfter)
}

// acceptance: STOCK-3
func TestListMovements_ExplicitWarehouseOverridesTheActiveOne(t *testing.T) {
	t.Parallel()
	f := newLedgerFixture(t)

	resp, err := f.svc.ListMovements(f.ctx, connect.NewRequest(&inventoryifacev1.ListMovementsRequest{
		WarehouseId: f.otherID, Limit: 50,
	}))
	require.NoError(t, err)
	require.Equal(t, int32(1), resp.Msg.Total)
	m := resp.Msg.Movements[0]
	require.Equal(t, f.otherID, m.WarehouseId)
	require.Equal(t, "Gudang Dua", m.WarehouseName)
	require.Equal(t, f.transfer, m.TransferId)
	require.Equal(t, int64(4), m.BalanceAfter)

	// Unset: the active warehouse (MAIN for this owner), as before.
	resp, err = f.svc.ListMovements(f.ctx, connect.NewRequest(&inventoryifacev1.ListMovementsRequest{Limit: 50}))
	require.NoError(t, err)
	require.Equal(t, int32(5), resp.Msg.Total) // lot1 x4 + lot2 x1, all in MAIN
	for _, m := range resp.Msg.Movements {
		require.Equal(t, f.mainID, m.WarehouseId)
	}
}

// acceptance: STOCK-10
func TestListMovements_TransferPairComesBackAsTransferTypes(t *testing.T) {
	t.Parallel()
	f := newLedgerFixture(t)

	out, err := f.svc.ListMovements(f.ctx, connect.NewRequest(&inventoryifacev1.ListMovementsRequest{BatchId: f.lot1, Limit: 50}))
	require.NoError(t, err)
	// Newest first in MAIN: WRITE_OFF, SALE, TRANSFER_OUT, PURCHASE.
	require.Equal(t, inventoryifacev1.MovementType_MOVEMENT_TYPE_TRANSFER_OUT, out.Msg.Movements[2].Type)
	require.Equal(t, f.transfer, out.Msg.Movements[2].TransferId)

	in, err := f.svc.ListMovements(f.ctx, connect.NewRequest(&inventoryifacev1.ListMovementsRequest{WarehouseId: f.otherID, Limit: 50}))
	require.NoError(t, err)
	require.Len(t, in.Msg.Movements, 1)
	require.Equal(t, inventoryifacev1.MovementType_MOVEMENT_TYPE_TRANSFER_IN, in.Msg.Movements[0].Type)
	require.Equal(t, f.transfer, in.Msg.Movements[0].TransferId)
}

// acceptance: STOCK-11
func TestListMovements_TypeFilterKnowsTransfersAndReturns(t *testing.T) {
	t.Parallel()
	f := newLedgerFixture(t)
	for _, mv := range []model.StockMovement{
		{BatchID: f.lot1, Qty: 1, Type: "RETURN", WarehouseID: f.mainID},
		{BatchID: f.lot1, Qty: -1, Type: "PURCHASE_RETURN", WarehouseID: f.mainID},
	} {
		mv.UserID = f.ownerID
		require.NoError(t, f.db.Create(&mv).Error)
	}

	count := func(wh string, typ inventoryifacev1.MovementType) []*inventoryifacev1.StockMovement {
		t.Helper()
		resp, err := f.svc.ListMovements(f.ctx, connect.NewRequest(&inventoryifacev1.ListMovementsRequest{
			WarehouseId: wh, Type: typ, Limit: 50,
		}))
		require.NoError(t, err)
		require.Equal(t, int32(len(resp.Msg.Movements)), resp.Msg.Total)
		for _, m := range resp.Msg.Movements {
			require.Equal(t, typ, m.Type)
		}
		return resp.Msg.Movements
	}
	require.Len(t, count(f.mainID, inventoryifacev1.MovementType_MOVEMENT_TYPE_TRANSFER_OUT), 1)
	require.Len(t, count(f.mainID, inventoryifacev1.MovementType_MOVEMENT_TYPE_TRANSFER_IN), 0)
	require.Len(t, count(f.otherID, inventoryifacev1.MovementType_MOVEMENT_TYPE_TRANSFER_IN), 1)
	require.Len(t, count(f.mainID, inventoryifacev1.MovementType_MOVEMENT_TYPE_RETURN), 1)
	require.Len(t, count(f.mainID, inventoryifacev1.MovementType_MOVEMENT_TYPE_PURCHASE_RETURN), 1)
}
