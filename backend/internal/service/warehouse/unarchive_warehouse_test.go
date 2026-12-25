package warehouse_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	warehouseifacev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/servicetest"
	warehousesvc "github.com/justmart/backend/internal/service/warehouse"
)

// A warehouse that still holds stock cannot be archived, whatever screen
// asks: the server refuses it and names the stock left. Once it is empty
// (the stock moved out) archiving works.
//
// acceptance: WAREHOUSE-17
func TestArchiveWarehouse_RefusedWhileItHoldsStock(t *testing.T) {
	t.Parallel()
	gormDB, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	svc := warehousesvc.NewWarehouseService(gormDB)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)

	created, err := svc.CreateWarehouse(ctx, connect.NewRequest(&warehouseifacev1.CreateWarehouseRequest{Code: "STK", Name: "Gudang Belakang"}))
	require.NoError(t, err)
	whID := created.Msg.Warehouse.Id

	prod := model.Product{SKU: "WH-STK", Name: "Kasa", Unit: "pcs", UnitPrice: 1000, Active: true}
	require.NoError(t, gormDB.Create(&prod).Error)
	lot := func(no string) string {
		b := model.Batch{ProductID: prod.ID, BatchNumber: no, ExpiryDate: time.Now().AddDate(1, 0, 0), ReceivedAt: time.Now()}
		require.NoError(t, gormDB.Create(&b).Error)
		return b.ID
	}
	move := func(batchID string, qty int32) {
		require.NoError(t, gormDB.Create(&model.StockMovement{
			BatchID: batchID, Qty: qty, Type: "PURCHASE", Reason: "seed", UserID: ownerID, WarehouseID: whID,
		}).Error)
	}
	a, b := lot("A"), lot("B")
	move(a, 12)
	move(b, 3)
	empty := lot("C") // came in and went out again: holds nothing
	move(empty, 4)
	move(empty, -4)

	_, err = svc.ArchiveWarehouse(ctx, connect.NewRequest(&warehouseifacev1.ArchiveWarehouseRequest{Id: whID}))
	require.Error(t, err)
	var ce *connect.Error
	require.ErrorAs(t, err, &ce)
	require.Equal(t, connect.CodeFailedPrecondition, ce.Code())
	require.Equal(t, "warehouse.has_stock", ce.Message())
	d, ok := errs.Detail[*warehouseifacev1.WarehouseServiceErr](err)
	require.True(t, ok)
	require.Equal(t, "Gudang Belakang", d.GetHasStock().GetWarehouseName())
	require.Equal(t, int64(15), d.GetHasStock().GetQuantity())
	require.Equal(t, int64(2), d.GetHasStock().GetLotCount())

	var w model.Warehouse
	require.NoError(t, gormDB.First(&w, "id = ?", whID).Error)
	require.True(t, w.Active, "still active")

	move(a, -12)
	move(b, -3)
	resp, err := svc.ArchiveWarehouse(ctx, connect.NewRequest(&warehouseifacev1.ArchiveWarehouseRequest{Id: whID}))
	require.NoError(t, err)
	require.False(t, resp.Msg.Warehouse.Active)
}

// "Aktifkan lagi": an archived warehouse comes back active with its members;
// unarchiving an active one changes nothing; an unknown id is NotFound.
//
// acceptance: WAREHOUSE-18
func TestUnarchiveWarehouse(t *testing.T) {
	t.Parallel()
	gormDB, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	svc := warehousesvc.NewWarehouseService(gormDB)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)

	created, err := svc.CreateWarehouse(ctx, connect.NewRequest(&warehouseifacev1.CreateWarehouseRequest{Code: "UNA", Name: "Cabang Lama"}))
	require.NoError(t, err)
	id := created.Msg.Warehouse.Id
	_, err = svc.GrantWarehouseAccess(ctx, connect.NewRequest(&warehouseifacev1.GrantWarehouseAccessRequest{UserId: ownerID, WarehouseId: id}))
	require.NoError(t, err)
	_, err = svc.ArchiveWarehouse(ctx, connect.NewRequest(&warehouseifacev1.ArchiveWarehouseRequest{Id: id}))
	require.NoError(t, err)

	resp, err := svc.UnarchiveWarehouse(ctx, connect.NewRequest(&warehouseifacev1.UnarchiveWarehouseRequest{Id: id}))
	require.NoError(t, err)
	require.True(t, resp.Msg.Warehouse.Active)
	var w model.Warehouse
	require.NoError(t, gormDB.First(&w, "id = ?", id).Error)
	require.True(t, w.Active)
	var members int64
	require.NoError(t, gormDB.Model(&model.UserWarehouse{}).Where("warehouse_id = ?", id).Count(&members).Error)
	require.Equal(t, int64(1), members, "membership kept")

	again, err := svc.UnarchiveWarehouse(ctx, connect.NewRequest(&warehouseifacev1.UnarchiveWarehouseRequest{Id: id}))
	require.NoError(t, err)
	require.True(t, again.Msg.Warehouse.Active)

	_, err = svc.UnarchiveWarehouse(ctx, connect.NewRequest(&warehouseifacev1.UnarchiveWarehouseRequest{Id: "00000000-0000-0000-0000-00000000dead"}))
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(err))
}
