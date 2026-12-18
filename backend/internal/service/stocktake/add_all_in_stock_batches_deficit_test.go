package stocktake_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	stocktakeifacev1 "github.com/justmart/backend/gen/stocktake_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// acceptance: RESTO-20
func TestAddAllInStockBatches_CountsAMinusDeficitLot(t *testing.T) {
	t.Parallel()
	svc, db, ctx, ownerID := newSvc(t)
	whID := defaultWarehouseID(t, db)
	minus := seedBatchWithStock(t, db, ownerID, whID, 2)
	require.NoError(t, db.Model(&model.Batch{}).Where("id = ?", minus).Update("is_deficit", true).Error)
	require.NoError(t, db.Create(&model.StockMovement{BatchID: minus, Qty: -6, Type: "SALE", UserID: ownerID, WarehouseID: whID}).Error)

	sessionID := startDraft(t, svc, ctx, "opname dapur")
	resp, err := svc.AddAllInStockBatches(ctx, connect.NewRequest(&stocktakeifacev1.AddAllInStockBatchesRequest{SessionId: sessionID}))
	require.NoError(t, err)
	require.Equal(t, int32(1), resp.Msg.AddedCount)

	get, err := svc.GetStocktake(ctx, connect.NewRequest(&stocktakeifacev1.GetStocktakeRequest{Id: sessionID}))
	require.NoError(t, err)
	require.Len(t, get.Msg.Lines, 1)
	require.Equal(t, minus, get.Msg.Lines[0].BatchId)
	require.Equal(t, int32(-4), get.Msg.Lines[0].ExpectedQty)

	// Counting it at 0 settles the minus (a +4 adjustment).
	recordCount(t, svc, ctx, get.Msg.Lines[0].Id, 0)
	_, err = svc.CompleteStocktake(ctx, connect.NewRequest(&stocktakeifacev1.CompleteStocktakeRequest{SessionId: sessionID}))
	require.NoError(t, err)
	var sum int64
	require.NoError(t, db.Model(&model.StockMovement{}).Where("batch_id = ? AND warehouse_id = ?", minus, whID).
		Select("COALESCE(SUM(qty), 0)").Scan(&sum).Error)
	require.Zero(t, sum)
}
