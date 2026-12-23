package batch_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	batchsvc "github.com/justmart/backend/internal/service/batch"
	"github.com/justmart/backend/internal/service/servicetest"
)

// Typed errors (docs/errors.md, card E3): Tambah batch, a lot's expiry
// correction and the stock import say what is wrong with the data a shop
// user needs (the lot, the unit and its size, what the file said).
// acceptance: ERR-28
func TestTypedErrors_BatchRefusalsCarryData(t *testing.T) {
	t.Parallel()
	db, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, db, cfg)
	svc := batchsvc.NewBatchService(db)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)
	prodID := seedProduct(t, db, "TE-PCT", "Paracetamol 500")
	box := boxUnit(t, db, prodID, 10, "strip")

	// 25 tablets are not whole strips of 10.
	_, err := svc.CreateBatch(ctx, connect.NewRequest(&inventoryifacev1.CreateBatchRequest{
		ProductId: prodID, ExpiryDate: "2030-01-31", InitialQuantity: 25, ProductUnitId: box, PackCostPrice: 30000,
	}))
	require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err))
	require.Equal(t, "batch.qty_not_whole_units", errs.Token(err))
	d, ok := errs.Detail[*inventoryifacev1.BatchServiceErr](err)
	require.True(t, ok)
	q := d.GetQtyNotWholeUnits()
	require.Equal(t, "Paracetamol 500", q.GetProductName())
	require.Equal(t, "strip", q.GetUnitName())
	require.Equal(t, int64(10), q.GetFactor())
	require.Equal(t, int64(25), q.GetQuantity())
	require.Equal(t, "tablet", q.GetBaseUnitName())

	// A bad received date is put on its field.
	_, err = svc.CreateBatch(ctx, connect.NewRequest(&inventoryifacev1.CreateBatchRequest{
		ProductId: prodID, ExpiryDate: "2030-01-31", ReceivedAt: "31-01-2026", InitialQuantity: 1,
	}))
	require.Equal(t, "batch.received_at_invalid", errs.Token(err))
	inv := errs.CommonOf(err).GetInvalidField()
	require.Equal(t, "received_at", inv.GetField())
	require.Equal(t, "date", inv.GetRule())
	require.Equal(t, "31-01-2026", inv.GetValue())

	// An unknown lot is the shared not-found with its id.
	missing := "00000000-0000-0000-0000-00000000dead"
	_, err = svc.GetBatch(ctx, connect.NewRequest(&inventoryifacev1.GetBatchRequest{Id: missing}))
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(err))
	require.Equal(t, "batch.not_found", errs.Token(err))
	require.Equal(t, "batch", errs.CommonOf(err).GetNotFound().GetEntity())
	require.Equal(t, missing, errs.CommonOf(err).GetNotFound().GetId())

	// Saving the date a lot already has names the lot and the date.
	made, err := svc.CreateBatch(ctx, connect.NewRequest(&inventoryifacev1.CreateBatchRequest{
		ProductId: prodID, BatchNumber: "LOT-7", ExpiryDate: "2030-01-31", InitialQuantity: 5,
	}))
	require.NoError(t, err)
	_, err = svc.SetBatchExpiry(ctx, connect.NewRequest(&inventoryifacev1.SetBatchExpiryRequest{
		BatchId: made.Msg.Batch.Id, ExpiryDate: "2030-01-31", Reason: "cek",
		ExpirySource: inventoryifacev1.ExpirySource_EXPIRY_SOURCE_ENTERED,
	}))
	require.Equal(t, "batch.expiry_unchanged", errs.Token(err))
	d, ok = errs.Detail[*inventoryifacev1.BatchServiceErr](err)
	require.True(t, ok)
	u := d.GetExpiryUnchanged()
	require.Equal(t, "LOT-7", u.GetBatchNumber())
	require.Equal(t, "Paracetamol 500", u.GetProductName())
	var lot model.Batch
	require.NoError(t, db.Where("id = ?", made.Msg.Batch.Id).First(&lot).Error)
	require.Equal(t, lot.ExpiryDate.Unix(), u.GetExpiryUnix())
}

// An import row carries its refusal as a typed error, like a single call
// would: the SKU nobody has, the unit the product lacks, the pabrik code.
// acceptance: ERR-28
func TestTypedErrors_ImportStockRowsCarryData(t *testing.T) {
	t.Parallel()
	db, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, db, cfg)
	svc := batchsvc.NewBatchService(db)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)
	seedProduct(t, db, "TE-AMX", "Amoxicillin 500")

	res, err := svc.ImportStock(ctx, connect.NewRequest(&inventoryifacev1.ImportStockRequest{
		DryRun: true,
		Rows: []*inventoryifacev1.ImportStockRow{
			{Sku: "NOPE", Quantity: 1},
			{Sku: "TE-AMX", Quantity: 2, Unit: "box"},
			{Sku: "TE-AMX", Quantity: 1, ManufacturerCode: "MFR-X"},
			{Sku: "TE-AMX", Quantity: 0},
		},
	}))
	require.NoError(t, err)
	r := res.Msg.Results
	require.Len(t, r, 4)
	for _, x := range r {
		require.Equal(t, inventoryifacev1.ImportStockStatus_IMPORT_STOCK_STATUS_ERROR, x.Status)
	}
	require.Equal(t, "batch.import_sku_not_found", r[0].Message)
	require.Equal(t, "NOPE", r[0].GetBatchError().GetSkuNotFound().GetSku())
	require.Equal(t, "batch.import_unit_not_found", r[1].Message)
	un := r[1].GetBatchError().GetImportUnitNotFound()
	require.Equal(t, "TE-AMX", un.GetSku())
	require.Equal(t, "Amoxicillin 500", un.GetProductName())
	require.Equal(t, "box", un.GetUnitName())
	require.Equal(t, "batch.import_manufacturer_not_found", r[2].Message)
	require.Equal(t, "MFR-X", r[2].GetBatchError().GetManufacturerCodeNotFound().GetCode())
	require.Equal(t, "batch.import_qty_invalid", r[3].Message)
	require.Equal(t, "quantity", r[3].GetCommonError().GetInvalidField().GetField())
	require.Equal(t, int64(1), r[3].GetCommonError().GetInvalidField().GetMin())

	_, err = svc.ImportStock(ctx, connect.NewRequest(&inventoryifacev1.ImportStockRequest{}))
	require.Equal(t, "batch.import_rows_required", errs.Token(err))
	require.Equal(t, "rows", errs.CommonOf(err).GetInvalidField().GetField())
}
