package warehouse_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	warehouseifacev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/servicetest"
	warehousesvc "github.com/justmart/backend/internal/service/warehouse"
)

// Warehouse refusals carry the names a manager reads: the main warehouse that
// cannot be archived, the warehouse that already has a code, the user who
// has no access.
// acceptance: ERR-30
func TestTypedErrors_WarehouseRefusalsCarryData(t *testing.T) {
	t.Parallel()
	db, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, db, cfg)
	svc := warehousesvc.NewWarehouseService(db)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)
	var main model.Warehouse
	require.NoError(t, db.Where("is_default").First(&main).Error)

	_, err := svc.ArchiveWarehouse(ctx, connect.NewRequest(&warehouseifacev1.ArchiveWarehouseRequest{Id: main.ID}))
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
	require.Equal(t, "warehouse.default_not_archivable", errs.Token(err))
	d, ok := errs.Detail[*warehouseifacev1.WarehouseServiceErr](err)
	require.True(t, ok)
	require.Equal(t, main.ID, d.GetDefaultNotArchivable().GetWarehouseId())
	require.Equal(t, main.Name, d.GetDefaultNotArchivable().GetWarehouseName())

	first, err := svc.CreateWarehouse(ctx, connect.NewRequest(&warehouseifacev1.CreateWarehouseRequest{Code: "TKO", Name: "Toko Depan"}))
	require.NoError(t, err)
	_, err = svc.CreateWarehouse(ctx, connect.NewRequest(&warehouseifacev1.CreateWarehouseRequest{Code: "tko", Name: "Toko Lain"}))
	require.Equal(t, connect.CodeAlreadyExists, connect.CodeOf(err))
	require.Equal(t, "warehouse.code_taken", errs.Token(err))
	taken := errs.CommonOf(err).GetTaken()
	require.Equal(t, "code", taken.GetField())
	require.Equal(t, "TKO", taken.GetValue())
	require.Equal(t, first.Msg.Warehouse.Id, taken.GetOtherId())
	require.Equal(t, "Toko Depan", taken.GetOtherName())

	u := model.User{Email: "kasir-te@shop.test", Name: "Ani", PasswordHash: "x", Role: "CASHIER", Active: true}
	require.NoError(t, db.Create(&u).Error)
	_, err = svc.SetDefaultWarehouse(ctx, connect.NewRequest(&warehouseifacev1.SetDefaultWarehouseRequest{
		UserId: u.ID, WarehouseId: first.Msg.Warehouse.Id,
	}))
	require.Equal(t, connect.CodePermissionDenied, connect.CodeOf(err))
	require.Equal(t, "warehouse.no_access", errs.Token(err))
	d, ok = errs.Detail[*warehouseifacev1.WarehouseServiceErr](err)
	require.True(t, ok)
	require.Equal(t, "Ani", d.GetNoAccess().GetUserName())
	require.Equal(t, "Toko Depan", d.GetNoAccess().GetWarehouseName())

	missing := "00000000-0000-0000-0000-00000000dead"
	_, err = svc.GetWarehouse(ctx, connect.NewRequest(&warehouseifacev1.GetWarehouseRequest{Id: missing}))
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(err))
	require.Equal(t, "warehouse.not_found", errs.Token(err))
	require.Equal(t, missing, errs.CommonOf(err).GetNotFound().GetId())
}
