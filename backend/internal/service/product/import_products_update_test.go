package product_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
	productsvc "github.com/justmart/backend/internal/service/product"
	"github.com/justmart/backend/internal/service/servicetest"
)

// The import dialog's two new modes: a check that saves nothing (dry_run) and a
// re-import that updates existing SKUs (update_existing).

// acceptance: IMPORT-2
func TestImportProducts_DryRunSavesNothing(t *testing.T) {
	t.Parallel()
	gormDB, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	svc := productsvc.NewProductService(gormDB)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)

	_, err := svc.CreateProduct(ctx, connect.NewRequest(importRow("OLD-1", "Indomie Goreng", "pcs", 3000)))
	require.NoError(t, err)

	resp, err := svc.ImportProducts(ctx, connect.NewRequest(&inventoryifacev1.ImportProductsRequest{
		DryRun:         true,
		UpdateExisting: true,
		Products: []*inventoryifacev1.CreateProductRequest{
			importRow("NEW-1", "Aqua 600 ml", "botol", 4000),
			importRow("OLD-1", "Indomie Goreng", "pcs", 3500),
			importRow("BAD-1", "", "pcs", 100),
		},
	}))
	require.NoError(t, err)
	require.Equal(t, int32(1), resp.Msg.Created)
	require.Equal(t, int32(1), resp.Msg.Updated)
	require.Equal(t, int32(1), resp.Msg.Errored)
	require.Equal(t, inventoryifacev1.ImportProductStatus_IMPORT_PRODUCT_STATUS_CREATED, resp.Msg.Results[0].Status)
	require.Empty(t, resp.Msg.Results[0].ProductId, "a checked row has no product")
	require.Equal(t, []string{"price"}, resp.Msg.Results[1].Changes)

	// Nothing was written.
	var n int64
	require.NoError(t, gormDB.Model(&model.Product{}).Count(&n).Error)
	require.Equal(t, int64(1), n)
	var old model.Product
	require.NoError(t, gormDB.Where("sku = ?", "OLD-1").First(&old).Error)
	require.Equal(t, int64(3000), old.UnitPrice)
}

// acceptance: IMPORT-3
func TestImportProducts_UpdateExistingBySKU(t *testing.T) {
	t.Parallel()
	gormDB, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	svc := productsvc.NewProductService(gormDB)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)

	seed := importRow("UPD-1", "Indomie", "pcs", 3000)
	seed.Units = []*inventoryifacev1.ProductUnitInput{{Name: "dus", Factor: 40, SellPrice: 110000, Sellable: true, Purchasable: true}}
	_, err := svc.CreateProduct(ctx, connect.NewRequest(seed))
	require.NoError(t, err)
	_, err = svc.CreateProduct(ctx, connect.NewRequest(importRow("SAME-1", "Aqua", "botol", 4000)))
	require.NoError(t, err)

	row := importRow("UPD-1", "Indomie Goreng", "PCS", 3500)
	row.Units = []*inventoryifacev1.ProductUnitInput{
		{Name: "DUS", Factor: 40, SellPrice: 120000},
		{Name: "pak", Factor: 5, SellPrice: 17000},
	}
	resp, err := svc.ImportProducts(ctx, connect.NewRequest(&inventoryifacev1.ImportProductsRequest{
		UpdateExisting: true,
		Products: []*inventoryifacev1.CreateProductRequest{
			row,
			importRow("SAME-1", "Aqua", "botol", 4000),
		},
	}))
	require.NoError(t, err)
	require.Equal(t, int32(1), resp.Msg.Updated)
	require.Equal(t, int32(1), resp.Msg.Unchanged)
	require.Equal(t, []string{"name", "price", "units"}, resp.Msg.Results[0].Changes)
	require.Equal(t, inventoryifacev1.ImportProductStatus_IMPORT_PRODUCT_STATUS_UNCHANGED, resp.Msg.Results[1].Status)

	var p model.Product
	require.NoError(t, gormDB.Where("sku = ?", "UPD-1").First(&p).Error)
	require.Equal(t, "Indomie Goreng", p.Name)
	require.Equal(t, int64(3500), p.UnitPrice)
	var prices int64
	require.NoError(t, gormDB.Model(&model.ProductPrice{}).Where("product_id = ?", p.ID).Count(&prices).Error)
	require.Equal(t, int64(2), prices, "a new price version")
	var units []model.ProductUnit
	require.NoError(t, gormDB.Where("product_id = ? AND active", p.ID).Order("factor").Find(&units).Error)
	require.Len(t, units, 3)
	require.Equal(t, int64(3500), units[0].SellPrice) // base follows the price
	require.Equal(t, "pak", units[1].Name)
	require.Equal(t, int64(120000), units[2].SellPrice)
}

// acceptance: IMPORT-11
func TestImportProducts_UpdateRefusesADifferentBaseUnit(t *testing.T) {
	t.Parallel()
	gormDB, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	svc := productsvc.NewProductService(gormDB)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)

	seed := importRow("BU-1", "Paracetamol", "tablet", 500)
	seed.Units = []*inventoryifacev1.ProductUnitInput{{Name: "strip", Factor: 10, SellPrice: 5000, Sellable: true, Purchasable: true}}
	_, err := svc.CreateProduct(ctx, connect.NewRequest(seed))
	require.NoError(t, err)

	badFactor := importRow("BU-1", "Paracetamol", "tablet", 500)
	badFactor.Units = []*inventoryifacev1.ProductUnitInput{{Name: "strip", Factor: 12, SellPrice: 5000}}
	resp, err := svc.ImportProducts(ctx, connect.NewRequest(&inventoryifacev1.ImportProductsRequest{
		UpdateExisting: true,
		Products: []*inventoryifacev1.CreateProductRequest{
			importRow("BU-1", "Paracetamol", "strip", 500),
		},
	}))
	require.NoError(t, err)
	require.Equal(t, int32(1), resp.Msg.Errored)
	require.Equal(t, "import.base_unit_differs", resp.Msg.Results[0].Message)

	resp, err = svc.ImportProducts(ctx, connect.NewRequest(&inventoryifacev1.ImportProductsRequest{
		UpdateExisting: true, Products: []*inventoryifacev1.CreateProductRequest{badFactor},
	}))
	require.NoError(t, err)
	require.Equal(t, "import.unit_factor_differs", resp.Msg.Results[0].Message)
}

// acceptance: IMPORT-12
func TestImportProducts_PrescriptionOnlyWithItsColumn(t *testing.T) {
	t.Parallel()
	gormDB, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	svc := productsvc.NewProductService(gormDB)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)

	seed := importRow("RX-1", "Amoxicillin", "tablet", 1500)
	seed.PrescriptionRequired = true
	_, err := svc.CreateProduct(ctx, connect.NewRequest(seed))
	require.NoError(t, err)

	// No column: the flag stays.
	resp, err := svc.ImportProducts(ctx, connect.NewRequest(&inventoryifacev1.ImportProductsRequest{
		UpdateExisting: true, Products: []*inventoryifacev1.CreateProductRequest{importRow("RX-1", "Amoxicillin", "tablet", 1500)},
	}))
	require.NoError(t, err)
	require.Equal(t, int32(1), resp.Msg.Unchanged)

	// With the column: it changes.
	resp, err = svc.ImportProducts(ctx, connect.NewRequest(&inventoryifacev1.ImportProductsRequest{
		UpdateExisting: true, PrescriptionColumn: true,
		Products: []*inventoryifacev1.CreateProductRequest{importRow("RX-1", "Amoxicillin", "tablet", 1500)},
	}))
	require.NoError(t, err)
	require.Equal(t, []string{"prescription"}, resp.Msg.Results[0].Changes)
	var p model.Product
	require.NoError(t, gormDB.Where("sku = ?", "RX-1").First(&p).Error)
	require.False(t, p.PrescriptionRequired)
}
