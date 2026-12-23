package transfer_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	warehouseifacev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/servicetest"
	transfersvc "github.com/justmart/backend/internal/service/transfer"
)

// A transfer short in the source names the product, the lot, the source
// warehouse and what the lot holds there (docs/errors.md, card E3); from and
// to the same warehouse names it.
// acceptance: ERR-26
func TestTypedErrors_TransferShortNamesTheLot(t *testing.T) {
	t.Parallel()
	db, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, db, cfg)
	svc := transfersvc.NewTransferService(db)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)
	from := defaultWarehouseID(t, db)
	to := seedWarehouse(t, db, "WH2", "Gudang Cabang")
	batchID := seedStockedBatch(t, db, ownerID, from, 5)
	var lot model.Batch
	require.NoError(t, db.Where("id = ?", batchID).First(&lot).Error)
	var src model.Warehouse
	require.NoError(t, db.Where("id = ?", from).First(&src).Error)

	_, err := svc.CreateTransfer(ctx, connect.NewRequest(&warehouseifacev1.CreateTransferRequest{
		FromWarehouseId: from, ToWarehouseId: to,
		Lines: []*warehouseifacev1.CreateTransferLineInput{{BatchId: batchID, Qty: 8}},
	}))
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
	require.Equal(t, "transfer.insufficient_stock", errs.Token(err))
	short := errs.CommonOf(err).GetLotInsufficientStock()
	require.Equal(t, lot.ProductID, short.GetProductId())
	require.Equal(t, "Paracetamol 500mg", short.GetProductName())
	require.Equal(t, batchID, short.GetBatchId())
	require.Equal(t, "B-001", short.GetBatchNumber())
	require.Equal(t, src.Name, short.GetWarehouseName())
	require.Equal(t, "tablet", short.GetUnitName())
	require.Equal(t, int64(5), short.GetAvailable())
	require.Equal(t, int64(8), short.GetRequested())

	_, err = svc.CreateTransfer(ctx, connect.NewRequest(&warehouseifacev1.CreateTransferRequest{
		FromWarehouseId: to, ToWarehouseId: to,
		Lines: []*warehouseifacev1.CreateTransferLineInput{{BatchId: batchID, Qty: 1}},
	}))
	require.Equal(t, "transfer.same_warehouse", errs.Token(err))
	d, ok := errs.Detail[*warehouseifacev1.StockTransferServiceErr](err)
	require.True(t, ok)
	require.Equal(t, "Gudang Cabang", d.GetSameWarehouse().GetWarehouseName())

	// An archived destination is named.
	require.NoError(t, db.Model(&model.Warehouse{}).Where("id = ?", to).Update("active", false).Error)
	_, err = svc.CreateTransfer(ctx, connect.NewRequest(&warehouseifacev1.CreateTransferRequest{
		FromWarehouseId: from, ToWarehouseId: to,
		Lines: []*warehouseifacev1.CreateTransferLineInput{{BatchId: batchID, Qty: 1}},
	}))
	require.Equal(t, "transfer.warehouse_inactive", errs.Token(err))
	require.Equal(t, "Gudang Cabang", errs.CommonOf(err).GetArchived().GetName())
}

// Transfer requests: a line the source cannot cover names the product and
// what is there; a second decision names the request and what it already is;
// the same product twice is named.
// acceptance: ERR-26
func TestTypedErrors_TransferRequestRefusalsCarryData(t *testing.T) {
	t.Parallel()
	e := newReqEnv(t)
	octx := servicetest.OwnerCtx(context.Background(), e.ownerID)
	batchID := seedStockedBatch(t, e.db, e.ownerID, e.from, 4)
	var lot model.Batch
	require.NoError(t, e.db.Where("id = ?", batchID).First(&lot).Error)

	_, err := e.svc.CreateTransferRequest(octx, connect.NewRequest(&warehouseifacev1.CreateTransferRequestRequest{
		FromWarehouseId: e.from, ToWarehouseId: e.to,
		Lines: []*warehouseifacev1.CreateTransferRequestLineInput{{ProductId: lot.ProductID, Qty: 1}, {ProductId: lot.ProductID, Qty: 2}},
	}))
	require.Equal(t, "transfer_request.duplicate_product", errs.Token(err))
	d, ok := errs.Detail[*warehouseifacev1.TransferRequestServiceErr](err)
	require.True(t, ok)
	require.Equal(t, "Paracetamol 500mg", d.GetDuplicateProduct().GetProductName())

	made, err := e.svc.CreateTransferRequest(octx, connect.NewRequest(&warehouseifacev1.CreateTransferRequestRequest{
		FromWarehouseId: e.from, ToWarehouseId: e.to,
		Lines: []*warehouseifacev1.CreateTransferRequestLineInput{{ProductId: lot.ProductID, Qty: 9}},
	}))
	require.NoError(t, err)
	id := made.Msg.Request.Id

	_, err = e.svc.ApproveTransferRequest(octx, connect.NewRequest(&warehouseifacev1.ApproveTransferRequestRequest{Id: id}))
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
	require.Equal(t, "transfer_request.insufficient_stock", errs.Token(err))
	short := errs.CommonOf(err).GetInsufficientStock()
	require.Equal(t, "Paracetamol 500mg", short.GetProductName())
	require.Equal(t, "tablet", short.GetUnitName())
	require.Equal(t, int64(4), short.GetAvailable())
	require.Equal(t, int64(9), short.GetRequested())

	_, err = e.svc.RejectTransferRequest(octx, connect.NewRequest(&warehouseifacev1.RejectTransferRequestRequest{Id: id, Reason: "habis"}))
	require.NoError(t, err)
	_, err = e.svc.RejectTransferRequest(octx, connect.NewRequest(&warehouseifacev1.RejectTransferRequestRequest{Id: id, Reason: "lagi"}))
	require.Equal(t, "transfer_request.not_pending", errs.Token(err))
	d, ok = errs.Detail[*warehouseifacev1.TransferRequestServiceErr](err)
	require.True(t, ok)
	require.Equal(t, made.Msg.Request.RequestNo, d.GetNotPending().GetRequestNo())
	require.Equal(t, "REJECTED", d.GetNotPending().GetStatus())
}
