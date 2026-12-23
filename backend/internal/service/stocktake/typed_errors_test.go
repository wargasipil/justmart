package stocktake_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	stocktakeifacev1 "github.com/justmart/backend/gen/stocktake_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
)

// Opname refusals name the opname, its warehouse and the line's lot.
// acceptance: ERR-27
func TestTypedErrors_StocktakeRefusalsCarryData(t *testing.T) {
	t.Parallel()
	svc, db, ctx, ownerID := newSvc(t)
	wh := defaultWarehouseID(t, db)
	var main model.Warehouse
	require.NoError(t, db.Where("id = ?", wh).First(&main).Error)

	sessionID := startDraft(t, svc, ctx, "Opname Desember")

	// A second opname in the same warehouse names the running one.
	_, err := svc.StartStocktake(ctx, connect.NewRequest(&stocktakeifacev1.StartStocktakeRequest{Name: "Lagi"}))
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
	require.Equal(t, "stocktake.draft_open", errs.Token(err))
	d, ok := errs.Detail[*stocktakeifacev1.StocktakeServiceErr](err)
	require.True(t, ok)
	require.Equal(t, sessionID, d.GetDraftOpen().GetStocktakeId())
	require.Equal(t, "Opname Desember", d.GetDraftOpen().GetStocktakeName())
	require.Equal(t, main.Name, d.GetDraftOpen().GetWarehouseName())

	// A line counted over cannot be a write-off: named by product + lot.
	batchID := seedBatchWithStock(t, db, ownerID, wh, 4)
	lineID := addBatch(t, svc, db, ctx, sessionID, batchID)
	recordCount(t, svc, ctx, lineID, 6)
	require.NoError(t, db.Model(&model.StocktakeLine{}).Where("id = ?", lineID).
		Updates(map[string]any{"disposition": "WRITE_OFF", "write_off_kind": "DAMAGED"}).Error)
	_, err = svc.CompleteStocktake(ctx, connect.NewRequest(&stocktakeifacev1.CompleteStocktakeRequest{SessionId: sessionID}))
	require.Equal(t, "stocktake.line_write_off_positive", errs.Token(err))
	d, ok = errs.Detail[*stocktakeifacev1.StocktakeServiceErr](err)
	require.True(t, ok)
	wp := d.GetWriteOffPositive()
	var lot model.Batch
	require.NoError(t, db.Where("id = ?", batchID).First(&lot).Error)
	require.Equal(t, lineID, wp.GetLineId())
	require.Equal(t, "Paracetamol", wp.GetProductName())
	require.Equal(t, lot.BatchNumber, wp.GetBatchNumber())
	require.Equal(t, "tablet", wp.GetUnitName())
	require.Equal(t, int64(2), wp.GetVariance())

	// Once voided, the opname names its status.
	_, err = svc.VoidStocktake(ctx, connect.NewRequest(&stocktakeifacev1.VoidStocktakeRequest{SessionId: sessionID}))
	require.NoError(t, err)
	_, err = svc.RecordCount(ctx, connect.NewRequest(&stocktakeifacev1.RecordCountRequest{LineId: lineID, CountedQty: 1}))
	require.Equal(t, "stocktake.not_draft", errs.Token(err))
	d, ok = errs.Detail[*stocktakeifacev1.StocktakeServiceErr](err)
	require.True(t, ok)
	require.Equal(t, "Opname Desember", d.GetNotDraft().GetStocktakeName())
	require.Equal(t, "VOIDED", d.GetNotDraft().GetStatus())

	missing := "00000000-0000-0000-0000-00000000dead"
	_, err = svc.RemoveLine(ctx, connect.NewRequest(&stocktakeifacev1.RemoveLineRequest{LineId: missing}))
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(err))
	require.Equal(t, "stocktake.line_not_found", errs.Token(err))
	require.Equal(t, missing, errs.CommonOf(err).GetNotFound().GetId())
}
