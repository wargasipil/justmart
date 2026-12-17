package batch_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
	batchsvc "github.com/justmart/backend/internal/service/batch"
	"github.com/justmart/backend/internal/service/servicetest"
)

// acceptance: IMPORT-5
func TestImportStock_DryRunSavesNothing(t *testing.T) {
	t.Parallel()
	gormDB, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	svc := batchsvc.NewBatchService(gormDB)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)

	seedProduct(t, gormDB, "DRY-1", "Aqua")
	good := stockRow("DRY-1", 12)
	good.BatchNumber = "L-1"
	again := stockRow("DRY-1", 5)
	again.BatchNumber = "L-1"

	resp, err := svc.ImportStock(ctx, connect.NewRequest(&inventoryifacev1.ImportStockRequest{
		DryRun: true,
		Rows:   []*inventoryifacev1.ImportStockRow{good, again, stockRow("NOPE", 3)},
	}))
	require.NoError(t, err)
	require.Equal(t, int32(1), resp.Msg.Created)
	require.Equal(t, int32(1), resp.Msg.Skipped, "the same lot twice in one file: the second is skipped")
	require.Equal(t, int32(1), resp.Msg.Errored)
	require.Empty(t, resp.Msg.Results[0].BatchId)

	var batches, moves int64
	require.NoError(t, gormDB.Model(&model.Batch{}).Count(&batches).Error)
	require.NoError(t, gormDB.Model(&model.StockMovement{}).Count(&moves).Error)
	require.Zero(t, batches)
	require.Zero(t, moves)

	// The real run agrees with the check.
	real, err := svc.ImportStock(ctx, connect.NewRequest(&inventoryifacev1.ImportStockRequest{
		Rows: []*inventoryifacev1.ImportStockRow{good, again, stockRow("NOPE", 3)},
	}))
	require.NoError(t, err)
	require.Equal(t, resp.Msg.Created, real.Msg.Created)
	require.Equal(t, resp.Msg.Skipped, real.Msg.Skipped)
	require.Equal(t, resp.Msg.Errored, real.Msg.Errored)
}
