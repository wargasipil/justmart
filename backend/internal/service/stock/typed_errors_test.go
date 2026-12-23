package stock_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/servicetest"
	stocksvc "github.com/justmart/backend/internal/service/stock"
)

// Taking more out of a lot than it holds (Koreksi stok) names the lot, the
// warehouse and what it holds; a zero quantity or a wrong type is a field rule.
// acceptance: ERR-27
func TestTypedErrors_StockCorrectionCarriesTheLot(t *testing.T) {
	t.Parallel()
	db, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, db, cfg)
	svc := stocksvc.NewStockService(db)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)
	var wh model.Warehouse
	require.NoError(t, db.Where("is_default").First(&wh).Error)

	p := model.Product{SKU: "TE-MOV", Name: "Minyak Goreng", Unit: "pcs", UnitPrice: 18000, Active: true}
	require.NoError(t, db.Create(&p).Error)
	b := model.Batch{ProductID: p.ID, BatchNumber: "MG-1", ExpiryDate: time.Now().AddDate(1, 0, 0), CostPrice: 15000, ReceivedAt: time.Now()}
	require.NoError(t, db.Create(&b).Error)
	require.NoError(t, db.Create(&model.StockMovement{BatchID: b.ID, Qty: 3, Type: "PURCHASE", Reason: "seed", UserID: ownerID, WarehouseID: wh.ID}).Error)

	_, err := svc.RecordMovement(ctx, connect.NewRequest(&inventoryifacev1.RecordMovementRequest{
		BatchId: b.ID, Qty: -5, Type: inventoryifacev1.MovementType_MOVEMENT_TYPE_WRITE_OFF, Reason: "rusak",
	}))
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
	require.Equal(t, "movement.negative_stock", errs.Token(err))
	short := errs.CommonOf(err).GetLotInsufficientStock()
	require.Equal(t, p.ID, short.GetProductId())
	require.Equal(t, "Minyak Goreng", short.GetProductName())
	require.Equal(t, b.ID, short.GetBatchId())
	require.Equal(t, "MG-1", short.GetBatchNumber())
	require.Equal(t, wh.ID, short.GetWarehouseId())
	require.Equal(t, wh.Name, short.GetWarehouseName())
	require.Equal(t, "pcs", short.GetUnitName())
	require.Equal(t, int64(3), short.GetAvailable())
	require.Equal(t, int64(5), short.GetRequested())

	_, err = svc.RecordMovement(ctx, connect.NewRequest(&inventoryifacev1.RecordMovementRequest{BatchId: b.ID, Qty: 0}))
	require.Equal(t, "movement.qty_zero", errs.Token(err))
	require.Equal(t, "not_zero", errs.CommonOf(err).GetInvalidField().GetRule())

	_, err = svc.RecordMovement(ctx, connect.NewRequest(&inventoryifacev1.RecordMovementRequest{
		BatchId: b.ID, Qty: 1, Type: inventoryifacev1.MovementType_MOVEMENT_TYPE_PURCHASE,
	}))
	require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err))
	require.Equal(t, "movement.type_invalid", errs.Token(err))
	require.Equal(t, []string{"ADJUSTMENT", "WRITE_OFF"}, errs.CommonOf(err).GetInvalidField().GetAllowed())
}
