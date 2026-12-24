package transfer_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	warehouseifacev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/service/servicetest"
	transfersvc "github.com/justmart/backend/internal/service/transfer"
)

// acceptance: RET-7
// Goods set aside on a Disiapkan supplier return do not move to another
// warehouse; the free rest does.
func TestCreateTransfer_HeldForASupplierReturnStays(t *testing.T) {
	t.Parallel()
	gormDB, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	svc := transfersvc.NewTransferService(gormDB)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)
	from := defaultWarehouseID(t, gormDB)
	to := seedWarehouse(t, gormDB, "WH-R", "Gudang Retur")
	lot := seedStockedBatch(t, gormDB, ownerID, from, 10)
	servicetest.HoldForReturn(t, gormDB, ownerID, from, lot, 7)

	_, err := svc.CreateTransfer(ctx, connect.NewRequest(&warehouseifacev1.CreateTransferRequest{
		FromWarehouseId: from, ToWarehouseId: to,
		Lines: []*warehouseifacev1.CreateTransferLineInput{{BatchId: lot, Qty: 4}},
	}))
	require.Error(t, err)
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
	require.Equal(t, int64(3), errs.CommonOf(err).GetLotInsufficientStock().Available)

	_, err = svc.CreateTransfer(ctx, connect.NewRequest(&warehouseifacev1.CreateTransferRequest{
		FromWarehouseId: from, ToWarehouseId: to,
		Lines: []*warehouseifacev1.CreateTransferLineInput{{BatchId: lot, Qty: 3}},
	}))
	require.NoError(t, err)
}
