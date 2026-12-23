package batch_test

import (
	"context"
	"errors"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
	batchsvc "github.com/justmart/backend/internal/service/batch"
	"github.com/justmart/backend/internal/service/servicetest"
)

// boxUnit seeds a box of `factor` base units on the product and returns its id.
func boxUnit(t *testing.T, gormDB *gorm.DB, productID string, factor int64, name ...string) string {
	t.Helper()
	n := "box"
	if len(name) > 0 {
		n = name[0]
	}
	u := model.ProductUnit{ProductID: productID, Name: n, Factor: factor, Sellable: true, Purchasable: true, Active: true}
	require.NoError(t, gormDB.Create(&u).Error)
	return u.ID
}

func requireToken(t *testing.T, err error, code connect.Code, token string) {
	t.Helper()
	require.Error(t, err)
	require.Equal(t, code, connect.CodeOf(err))
	var ce *connect.Error
	require.True(t, errors.As(err, &ce))
	require.Equal(t, token, ce.Message())
}

// Tambah batch in a pack: "2 box at Rp 65.000 per box" keeps 65.000 exactly on
// the lot, with the half-up per-base figure every reader uses (65.000 / 30 =
// 2.166,67 -> 2.167), and 60 base units in stock.
//
// acceptance: ADDBATCH-5
func TestCreateBatch_PackCostIsExact(t *testing.T) {
	t.Parallel()
	gormDB, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	svc := batchsvc.NewBatchService(gormDB)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)

	prodID := seedProduct(t, gormDB, "CB-PACK-1", "Pack Med")
	boxID := boxUnit(t, gormDB, prodID, 30)

	resp, err := svc.CreateBatch(ctx, connect.NewRequest(&inventoryifacev1.CreateBatchRequest{
		ProductId:       prodID,
		BatchNumber:     "CB-PACK-LOT",
		ExpiryDate:      "2030-06-30",
		InitialQuantity: 60,
		ProductUnitId:   boxID,
		PackCostPrice:   65_000,
		CostPrice:       1, // ignored: the pack price decides
	}))
	require.NoError(t, err)
	b := resp.Msg.Batch
	require.Equal(t, int64(2_167), b.CostPrice)
	require.Equal(t, int64(65_000), b.CostPackPrice)
	require.Equal(t, int64(30), b.CostPackFactor)
	require.Equal(t, int64(60), b.CurrentQuantity)

	var row model.Batch
	require.NoError(t, gormDB.Where("id = ?", b.Id).First(&row).Error)
	require.Equal(t, int64(65_000), row.CostPackPrice)
	require.Equal(t, int64(30), row.CostPackFactor)
}

// The base unit (or no unit at all) keeps the old meaning: the cost is per base
// and no pack figure is stamped.
//
// acceptance: ADDBATCH-5
func TestCreateBatch_BaseUnitCostIsPerBase(t *testing.T) {
	t.Parallel()
	gormDB, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	svc := batchsvc.NewBatchService(gormDB)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)

	prodID := seedProduct(t, gormDB, "CB-PACK-2", "Base Med")
	base := model.ProductUnit{ProductID: prodID, Name: "tablet", Factor: 1, IsBase: true, Sellable: true, Purchasable: true, Active: true}
	require.NoError(t, gormDB.Create(&base).Error)

	resp, err := svc.CreateBatch(ctx, connect.NewRequest(&inventoryifacev1.CreateBatchRequest{
		ProductId: prodID, ExpiryDate: "2030-06-30", InitialQuantity: 7,
		ProductUnitId: base.ID, PackCostPrice: 2_500,
	}))
	require.NoError(t, err)
	require.Equal(t, int64(2_500), resp.Msg.Batch.CostPrice)
	require.Zero(t, resp.Msg.Batch.CostPackPrice)
	require.Zero(t, resp.Msg.Batch.CostPackFactor)
}

// A unit of another product, an archived unit, or a quantity that is not whole
// boxes is refused with a token, and nothing is written.
//
// acceptance: ADDBATCH-5
func TestCreateBatch_UnitChecks(t *testing.T) {
	t.Parallel()
	gormDB, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	svc := batchsvc.NewBatchService(gormDB)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)

	prodID := seedProduct(t, gormDB, "CB-PACK-3", "Checked Med")
	otherID := seedProduct(t, gormDB, "CB-PACK-4", "Other Med")
	boxID := boxUnit(t, gormDB, prodID, 30)
	otherBox := boxUnit(t, gormDB, otherID, 30)
	oldBox := boxUnit(t, gormDB, prodID, 12, "dus")
	require.NoError(t, gormDB.Model(&model.ProductUnit{}).Where("id = ?", oldBox).Update("active", false).Error)

	call := func(unitID string, qty int64) error {
		_, err := svc.CreateBatch(ctx, connect.NewRequest(&inventoryifacev1.CreateBatchRequest{
			ProductId: prodID, ExpiryDate: "2030-06-30", InitialQuantity: qty,
			ProductUnitId: unitID, PackCostPrice: 65_000,
		}))
		return err
	}
	requireToken(t, call(otherBox, 30), connect.CodeInvalidArgument, "batch.unit_not_found")
	requireToken(t, call(oldBox, 24), connect.CodeInvalidArgument, "batch.unit_not_found")
	requireToken(t, call(boxID, 45), connect.CodeInvalidArgument, "batch.qty_not_whole_units")

	_, err := svc.CreateBatch(ctx, connect.NewRequest(&inventoryifacev1.CreateBatchRequest{
		ProductId: prodID, ExpiryDate: "2030-06-30", InitialQuantity: 30,
		ProductUnitId: boxID, PackCostPrice: -1,
	}))
	requireToken(t, err, connect.CodeInvalidArgument, "batch.cost_negative")

	var n int64
	require.NoError(t, gormDB.Model(&model.Batch{}).Where("product_id = ?", prodID).Count(&n).Error)
	require.Zero(t, n)
}
