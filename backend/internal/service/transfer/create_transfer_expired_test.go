package transfer_test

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
	transfersvc "github.com/justmart/backend/internal/service/transfer"
)

// An expired lot never moves, even when the request is built by hand (the
// browser's FEFO pick already skips it): the transfer is refused with the
// lot named and nothing is written. A lot expiring TODAY still moves.
//
// acceptance: TRANSFER-29
func TestCreateTransfer_ExpiredLotRefused(t *testing.T) {
	t.Parallel()
	gormDB, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	svc := transfersvc.NewTransferService(gormDB)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)

	from := defaultWarehouseID(t, gormDB)
	to := seedWarehouse(t, gormDB, "WHX", "Gudang Cabang")
	expired := seedStockedBatch(t, gormDB, ownerID, from, 10)
	require.NoError(t, gormDB.Model(&model.Batch{}).Where("id = ?", expired).
		Updates(map[string]any{"expiry_date": time.Now().AddDate(0, 0, -1), "batch_number": "OLD-1"}).Error)
	today := seedStockedBatch(t, gormDB, ownerID, from, 10)
	require.NoError(t, gormDB.Model(&model.Batch{}).Where("id = ?", today).
		Update("expiry_date", time.Now()).Error)

	_, err := svc.CreateTransfer(ctx, connect.NewRequest(&warehouseifacev1.CreateTransferRequest{
		FromWarehouseId: from, ToWarehouseId: to,
		Lines: []*warehouseifacev1.CreateTransferLineInput{{BatchId: today, Qty: 2}, {BatchId: expired, Qty: 5}},
	}))
	require.Error(t, err)
	var ce *connect.Error
	require.ErrorAs(t, err, &ce)
	require.Equal(t, connect.CodeFailedPrecondition, ce.Code())
	require.Equal(t, "transfer.lot_expired", ce.Message())
	d, ok := errs.Detail[*warehouseifacev1.StockTransferServiceErr](err)
	require.True(t, ok)
	require.Equal(t, expired, d.GetLotExpired().GetBatchId())
	require.Equal(t, "OLD-1", d.GetLotExpired().GetBatchNumber())
	require.Equal(t, "Paracetamol 500mg", d.GetLotExpired().GetProductName())

	var moves int64
	require.NoError(t, gormDB.Model(&model.StockMovement{}).Where("warehouse_id = ?", to).Count(&moves).Error)
	require.Zero(t, moves, "nothing moved")

	_, err = svc.CreateTransfer(ctx, connect.NewRequest(&warehouseifacev1.CreateTransferRequest{
		FromWarehouseId: from, ToWarehouseId: to,
		Lines: []*warehouseifacev1.CreateTransferLineInput{{BatchId: today, Qty: 2}},
	}))
	require.NoError(t, err, "expiring today is not expired yet")
}
