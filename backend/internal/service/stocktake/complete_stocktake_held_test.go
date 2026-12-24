package stocktake_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	stocktakeifacev1 "github.com/justmart/backend/gen/stocktake_iface/v1"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/servicetest"
)

// acceptance: RET-9
// Goods set aside on a Disiapkan supplier return are off the shelf: the count
// expects only the free qty, shows the held qty apart, and a full shelf count
// is no shortage. They stay held after the count.
func TestCompleteStocktake_HeldGoodsAreNotAShortage(t *testing.T) {
	t.Parallel()
	svc, db, ctx, ownerID := newSvc(t)
	wh := defaultWarehouseID(t, db)
	lot := seedBatchWithStock(t, db, ownerID, wh, 10)
	servicetest.HoldForReturn(t, db, ownerID, wh, lot, 4)

	sid := startDraft(t, svc, ctx, "Opname retur")
	lineID := addBatch(t, svc, db, ctx, sid, lot)
	get, err := svc.GetStocktake(ctx, connect.NewRequest(&stocktakeifacev1.GetStocktakeRequest{Id: sid}))
	require.NoError(t, err)
	require.Equal(t, int32(6), get.Msg.Lines[0].ExpectedQty)
	require.Equal(t, int32(4), get.Msg.Lines[0].HeldQty)

	recordCount(t, svc, ctx, lineID, 6) // the shelf holds the 6 free
	_, err = svc.CompleteStocktake(ctx, connect.NewRequest(&stocktakeifacev1.CompleteStocktakeRequest{SessionId: sid}))
	require.NoError(t, err)
	total, err := common.BatchQtyInWarehouse(context.Background(), db, lot, wh)
	require.NoError(t, err)
	require.Equal(t, int64(10), total) // no correction written
	free, err := common.FreeQtyInWarehouse(db, lot, wh)
	require.NoError(t, err)
	require.Equal(t, int64(6), free)
}
