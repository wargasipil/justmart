package product_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	catalogv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/printer"
	productsvc "github.com/justmart/backend/internal/service/product"
	"github.com/justmart/backend/internal/service/servicetest"
)

// Typed errors (docs/errors.md): the product service's refusals carry the
// data a screen needs to say what happened, next to the unchanged token.
// Engine-agnostic: passes on SQLite and Postgres.

func productErrOf(t *testing.T, err error) *catalogv1.ProductServiceErr {
	t.Helper()
	pe, ok := errs.Detail[*catalogv1.ProductServiceErr](err)
	require.True(t, ok, "want a ProductServiceErr detail, got %v", err)
	return pe
}

// A taken SKU names the product that has it, on create and on update.
// acceptance: ERR-4
func TestTypedErrors_SkuTakenNamesTheOtherProduct(t *testing.T) {
	t.Parallel()
	db, cfg := servicetest.New(t)
	svc := productsvc.NewProductService(db)
	ctx := servicetest.OwnerCtx(context.Background(), servicetest.EnsureOwner(t, db, cfg))
	firstID := seedProduct(t, svc, ctx, "PCT-500", "Paracetamol 500", 2500)
	otherID := seedProduct(t, svc, ctx, "AMX-500", "Amoxicillin 500", 1500)

	_, err := svc.CreateProduct(ctx, connect.NewRequest(&catalogv1.CreateProductRequest{
		Sku: "PCT-500", Name: "Copy", Unit: "tablet", UnitPrice: 1,
	}))
	require.Equal(t, connect.CodeAlreadyExists, connect.CodeOf(err))
	require.Equal(t, "product.sku_taken", errs.Token(err))
	st := productErrOf(t, err).GetSkuTaken()
	require.Equal(t, "PCT-500", st.GetSku())
	require.Equal(t, firstID, st.GetProductId())
	require.Equal(t, "Paracetamol 500", st.GetProductName())

	_, err = svc.UpdateProduct(ctx, connect.NewRequest(&catalogv1.UpdateProductRequest{
		Id: otherID, Sku: "PCT-500", Name: "Amoxicillin 500", Unit: "tablet", UnitPrice: 1500,
	}))
	require.Equal(t, "product.sku_taken", errs.Token(err))
	st = productErrOf(t, err).GetSkuTaken()
	require.Equal(t, firstID, st.GetProductId())
	require.Equal(t, "Paracetamol 500", st.GetProductName())
}

// The other refusals carry their data too: a missing field names it, an
// unknown product names the entity + id, an archived category its name, the
// label cap the count asked and the cap, an import row its typed error.
// acceptance: ERR-5
func TestTypedErrors_ProductRefusalsCarryData(t *testing.T) {
	t.Parallel()
	e := newCatEnv(t)
	ctx, svc := e.ctx, e.svc

	_, err := svc.CreateProduct(ctx, connect.NewRequest(&catalogv1.CreateProductRequest{Sku: "X-1", Name: "  ", Unit: "tablet"}))
	require.Equal(t, "product.required", errs.Token(err))
	inv := errs.CommonOf(err).GetInvalidField()
	require.Equal(t, "name", inv.GetField())
	require.Equal(t, "required", inv.GetRule())

	_, err = svc.CreateProduct(ctx, connect.NewRequest(&catalogv1.CreateProductRequest{Sku: "X-1", Name: "X", Unit: "tablet", UnitPrice: -5}))
	require.Equal(t, "product.unit_price_negative", errs.Token(err))
	require.Equal(t, "unit_price", errs.CommonOf(err).GetInvalidField().GetField())

	missing := "00000000-0000-0000-0000-00000000dead"
	_, err = svc.GetProduct(ctx, connect.NewRequest(&catalogv1.GetProductRequest{Id: missing}))
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(err))
	nf := errs.CommonOf(err).GetNotFound()
	require.Equal(t, "product", nf.GetEntity())
	require.Equal(t, missing, nf.GetId())

	catID := e.category(t, "Vitamin", "")
	_, err = e.cats.ArchiveCategory(ctx, connect.NewRequest(&catalogv1.ArchiveCategoryRequest{Id: catID}))
	require.NoError(t, err)
	_, err = e.productIn(t, "VIT-C", catID)
	require.Equal(t, "category.archived", errs.Token(err))
	ar := errs.CommonOf(err).GetArchived()
	require.Equal(t, "category", ar.GetEntity())
	require.Equal(t, catID, ar.GetId())
	require.Equal(t, "Vitamin", ar.GetName())

	lsvc, _, lctx, _ := labelEnv(t)
	a := seedProduct(t, lsvc, lctx, "LBL-1", "Paracetamol", 2500)
	_, err = lsvc.PrintProductLabels(lctx, connect.NewRequest(&catalogv1.PrintProductLabelsRequest{
		Items: []*catalogv1.PrintProductLabelsItem{{ProductId: a, Copies: printer.MaxLabelsPerJob + 20}},
	}))
	require.Equal(t, "product.labels_over_limit", errs.Token(err))
	lo := productErrOf(t, err).GetLabelsOverLimit()
	require.EqualValues(t, printer.MaxLabelsPerJob+20, lo.GetRequested())
	require.EqualValues(t, printer.MaxLabelsPerJob, lo.GetMax())

	_, err = svc.CreateProduct(ctx, connect.NewRequest(&catalogv1.CreateProductRequest{Sku: "BU-9", Name: "Ibuprofen", Unit: "tablet", UnitPrice: 900}))
	require.NoError(t, err)
	resp, err := svc.ImportProducts(ctx, connect.NewRequest(&catalogv1.ImportProductsRequest{
		UpdateExisting: true,
		Products: []*catalogv1.CreateProductRequest{
			{Sku: "BU-9", Name: "Ibuprofen", Unit: "strip", UnitPrice: 900},
			{Sku: "", Name: "No SKU", Unit: "tablet"},
		},
	}))
	require.NoError(t, err)
	row := resp.Msg.Results[0]
	require.Equal(t, "import.base_unit_differs", row.GetMessage())
	bu := row.GetProductError().GetBaseUnitDiffers()
	require.Equal(t, "BU-9", bu.GetSku())
	require.Equal(t, "tablet", bu.GetCurrentUnit())
	require.Equal(t, "strip", bu.GetFileUnit())
	require.Equal(t, "sku", resp.Msg.Results[1].GetCommonError().GetInvalidField().GetField())
}
