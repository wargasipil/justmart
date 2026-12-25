package batch_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	batchsvc "github.com/justmart/backend/internal/service/batch"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/servicetest"
)

// dayIn is today + n days as YYYY-MM-DD (shop-local), never a literal: an
// expiry that means "yesterday" must stay yesterday on every run.
func dayIn(n int) string { return time.Now().AddDate(0, 0, n).Format(common.DateLayout) }

// Tambah batch with an expiry already past: a pharmacy refuses it (the rule
// Terima barang follows), a shop takes it (its dialog only warns), and an
// expiry of today is still fine everywhere (a lot sells ON its expiry date).
//
// acceptance: ADDBATCH-7
func TestCreateBatch_PastExpiryRefusedInPharmacy(t *testing.T) {
	t.Parallel()
	gormDB, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	svc := batchsvc.NewBatchService(gormDB)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)
	prodID := seedProduct(t, gormDB, "CB-PAST", "Amoxicillin")
	req := func(date string) *connect.Request[inventoryifacev1.CreateBatchRequest] {
		return connect.NewRequest(&inventoryifacev1.CreateBatchRequest{
			ProductId: prodID, ExpiryDate: date, InitialQuantity: 5,
			ExpirySource: inventoryifacev1.ExpirySource_EXPIRY_SOURCE_ENTERED,
		})
	}

	_, err := svc.CreateBatch(ctx, req(dayIn(-1)))
	require.NoError(t, err, "a shop is only warned")

	require.NoError(t, common.SetBussinessType(ctx, gormDB, common.BussinessTypePharmacyShop))
	_, err = svc.CreateBatch(ctx, req(dayIn(-1)))
	requireBatchToken(t, err, connect.CodeFailedPrecondition, "batch.expiry_past")
	d, ok := errs.Detail[*inventoryifacev1.BatchServiceErr](err)
	require.True(t, ok)
	require.Equal(t, prodID, d.GetExpiryPast().GetProductId())
	require.Equal(t, "Amoxicillin", d.GetExpiryPast().GetProductName())
	require.NotZero(t, d.GetExpiryPast().GetExpiryUnix())

	_, err = svc.CreateBatch(ctx, req(dayIn(0)))
	require.NoError(t, err, "today is not past yet")

	var n int64
	require.NoError(t, gormDB.Model(&model.Batch{}).Where("product_id = ?", prodID).Count(&n).Error)
	require.Equal(t, int64(2), n, "the refused lot was not made")
}

// The stock import refuses a blank expiry ("does not expire") for a
// prescription medicine in a pharmacy, row by row, like Tambah batch does;
// the other rows still come in.
//
// acceptance: IMPORT-14
func TestImportStock_RxBlankExpiryRefusedPerRow(t *testing.T) {
	t.Parallel()
	gormDB, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	svc := batchsvc.NewBatchService(gormDB)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)
	rxID := seedProduct(t, gormDB, "IS-RX", "Amoxicillin")
	require.NoError(t, gormDB.Model(&model.Product{}).Where("id = ?", rxID).Update("prescription_required", true).Error)
	seedProduct(t, gormDB, "IS-OTC", "Vitamin C")

	rows := func() []*inventoryifacev1.ImportStockRow {
		dated := stockRow("IS-RX", 4)
		dated.ExpiryDate = dayIn(400)
		return []*inventoryifacev1.ImportStockRow{stockRow("IS-RX", 10), stockRow("IS-OTC", 10), dated}
	}

	// A shop: no prescription rule, everything comes in.
	resp, err := svc.ImportStock(ctx, connect.NewRequest(&inventoryifacev1.ImportStockRequest{Rows: rows(), DryRun: true}))
	require.NoError(t, err)
	require.Equal(t, int32(3), resp.Msg.Created)

	require.NoError(t, common.SetBussinessType(ctx, gormDB, common.BussinessTypePharmacyShop))
	for _, dry := range []bool{true, false} {
		resp, err = svc.ImportStock(ctx, connect.NewRequest(&inventoryifacev1.ImportStockRequest{Rows: rows(), DryRun: dry}))
		require.NoError(t, err)
		require.Equal(t, int32(2), resp.Msg.Created, "dry_run=%v", dry)
		require.Equal(t, int32(1), resp.Msg.Errored, "dry_run=%v", dry)
		bad := resp.Msg.Results[0]
		require.Equal(t, inventoryifacev1.ImportStockStatus_IMPORT_STOCK_STATUS_ERROR, bad.Status)
		require.Equal(t, "batch.expiry_required", bad.Message)
		require.Equal(t, "Amoxicillin", bad.GetBatchError().GetExpiryRequired().GetProductName())
	}
	var n int64
	require.NoError(t, gormDB.Model(&model.Batch{}).Where("product_id = ? AND expiry_source = ?", rxID, "NONE").Count(&n).Error)
	require.Zero(t, n, "no never-expiring lot of the Rx medicine")
}

// Re-importing the same file is a no-op for rows WITHOUT a batch number too:
// the key is product + target warehouse + expiry (date and source) + unit
// cost + base quantity of an earlier import's movement. A row that differs in
// any of them, or a lot added by hand, is not a duplicate. The same row twice
// in one file is skipped the second time.
//
// acceptance: IMPORT-15
func TestImportStock_RowWithoutBatchNumberNotImportedTwice(t *testing.T) {
	t.Parallel()
	gormDB, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	svc := batchsvc.NewBatchService(gormDB)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)
	prodID := seedProduct(t, gormDB, "IS-NONUM", "Kapas")
	exp := dayIn(300)
	row := func(qty, cost int64, expiry string) *inventoryifacev1.ImportStockRow {
		r := stockRow("IS-NONUM", qty)
		r.CostPrice = cost
		r.ExpiryDate = expiry
		return r
	}
	file := func() []*inventoryifacev1.ImportStockRow {
		return []*inventoryifacev1.ImportStockRow{row(10, 1500, exp), row(10, 1500, ""), row(10, 1500, exp)}
	}

	first, err := svc.ImportStock(ctx, connect.NewRequest(&inventoryifacev1.ImportStockRequest{Rows: file()}))
	require.NoError(t, err)
	require.Equal(t, int32(2), first.Msg.Created)
	require.Equal(t, int32(1), first.Msg.Skipped, "the same row twice in one file")

	for _, dry := range []bool{true, false} {
		again, err := svc.ImportStock(ctx, connect.NewRequest(&inventoryifacev1.ImportStockRequest{Rows: file(), DryRun: dry}))
		require.NoError(t, err)
		require.Equal(t, int32(0), again.Msg.Created, "dry_run=%v", dry)
		require.Equal(t, int32(3), again.Msg.Skipped, "dry_run=%v", dry)
	}

	// A hand-added lot with the same expiry and cost is not "imported before".
	_, err = svc.CreateBatch(ctx, connect.NewRequest(&inventoryifacev1.CreateBatchRequest{
		ProductId: prodID, ExpiryDate: dayIn(200), CostPrice: 1500, InitialQuantity: 10,
		ExpirySource: inventoryifacev1.ExpirySource_EXPIRY_SOURCE_ENTERED,
	}))
	require.NoError(t, err)
	other, err := svc.ImportStock(ctx, connect.NewRequest(&inventoryifacev1.ImportStockRequest{
		Rows: []*inventoryifacev1.ImportStockRow{row(10, 1500, dayIn(200)), row(10, 1600, exp), row(12, 1500, exp)},
	}))
	require.NoError(t, err)
	require.Equal(t, int32(3), other.Msg.Created, "a hand-added lot, another cost, another quantity")

	var n int64
	require.NoError(t, gormDB.Model(&model.Batch{}).Where("product_id = ?", prodID).Count(&n).Error)
	require.Equal(t, int64(6), n)
}

// The duplicate check looks only at the target warehouse: a lot number that
// exists in another warehouse does not stop the import here, while the same
// number already in this warehouse is skipped.
//
// acceptance: IMPORT-16
func TestImportStock_DuplicateCheckIsPerWarehouse(t *testing.T) {
	t.Parallel()
	gormDB, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	svc := batchsvc.NewBatchService(gormDB)
	seedProduct(t, gormDB, "IS-WH", "Masker")
	branch := model.Warehouse{Code: "CBG", Name: "Cabang", Active: true}
	require.NoError(t, gormDB.Create(&branch).Error)
	var main model.Warehouse
	require.NoError(t, gormDB.Where("is_default").First(&main).Error)
	inMain := servicetest.CtxInWarehouse(context.Background(), common.RoleOwner, ownerID, main.ID)
	inBranch := servicetest.CtxInWarehouse(context.Background(), common.RoleOwner, ownerID, branch.ID)
	row := func() []*inventoryifacev1.ImportStockRow {
		r := stockRow("IS-WH", 7)
		r.BatchNumber = "LOT-W"
		return []*inventoryifacev1.ImportStockRow{r}
	}

	first, err := svc.ImportStock(inMain, connect.NewRequest(&inventoryifacev1.ImportStockRequest{Rows: row()}))
	require.NoError(t, err)
	require.Equal(t, int32(1), first.Msg.Created)

	there, err := svc.ImportStock(inBranch, connect.NewRequest(&inventoryifacev1.ImportStockRequest{Rows: row()}))
	require.NoError(t, err)
	require.Equal(t, int32(1), there.Msg.Created, "another warehouse: not a duplicate")

	again, err := svc.ImportStock(inBranch, connect.NewRequest(&inventoryifacev1.ImportStockRequest{Rows: row()}))
	require.NoError(t, err)
	require.Equal(t, int32(1), again.Msg.Skipped, "the same warehouse: skipped")

	var inBranchQty int64
	require.NoError(t, gormDB.Model(&model.StockMovement{}).Where("warehouse_id = ?", branch.ID).
		Select("COALESCE(SUM(qty), 0)").Scan(&inBranchQty).Error)
	require.Equal(t, int64(7), inBranchQty)
}
