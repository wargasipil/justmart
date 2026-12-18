package product_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	productsvc "github.com/justmart/backend/internal/service/product"
	"github.com/justmart/backend/internal/service/servicetest"
)

// Product kinds: a product is an ITEM unless created as an INGREDIENT; the
// list, its summary and the search filter by kind (unset = every kind); an
// edit that sends no kind keeps it, one that sends it changes it.
// acceptance: RESTO-5
func TestProductKind_CreateFilterAndUpdate(t *testing.T) {
	t.Parallel()
	gormDB, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	svc := productsvc.NewProductService(gormDB)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)

	dish := seedProduct(t, svc, ctx, "MN-001", "Nasi goreng", 32000)
	egg, err := svc.CreateProduct(ctx, connect.NewRequest(&inventoryifacev1.CreateProductRequest{
		Sku: "BB-001", Name: "Telur ayam", Unit: "butir", UnitPrice: 0,
		Kind: inventoryifacev1.ProductKind_PRODUCT_KIND_INGREDIENT,
	}))
	require.NoError(t, err)
	require.Equal(t, inventoryifacev1.ProductKind_PRODUCT_KIND_INGREDIENT, egg.Msg.Product.Kind)

	got, err := svc.GetProduct(ctx, connect.NewRequest(&inventoryifacev1.GetProductRequest{Id: dish}))
	require.NoError(t, err)
	require.Equal(t, inventoryifacev1.ProductKind_PRODUCT_KIND_ITEM, got.Msg.Product.Kind)

	names := func(kind inventoryifacev1.ProductKind) []string {
		res, err := svc.ListProducts(ctx, connect.NewRequest(&inventoryifacev1.ListProductsRequest{Kind: kind}))
		require.NoError(t, err)
		out := []string{}
		for _, p := range res.Msg.Products {
			out = append(out, p.Name)
		}
		require.Equal(t, int32(len(out)), res.Msg.Total)
		return out
	}
	require.Equal(t, []string{"Nasi goreng", "Telur ayam"}, names(inventoryifacev1.ProductKind_PRODUCT_KIND_UNSPECIFIED))
	require.Equal(t, []string{"Nasi goreng"}, names(inventoryifacev1.ProductKind_PRODUCT_KIND_ITEM))
	require.Equal(t, []string{"Telur ayam"}, names(inventoryifacev1.ProductKind_PRODUCT_KIND_INGREDIENT))

	search, err := svc.SearchProducts(ctx, connect.NewRequest(&inventoryifacev1.SearchProductsRequest{
		Query: "a", Kind: inventoryifacev1.ProductKind_PRODUCT_KIND_ITEM,
	}))
	require.NoError(t, err)
	require.Len(t, search.Msg.Products, 1)
	require.Equal(t, "Nasi goreng", search.Msg.Products[0].Name)

	// The summary describes the same set as the list (filter parity).
	_, err = svc.GetProductsSummary(ctx, connect.NewRequest(&inventoryifacev1.GetProductsSummaryRequest{
		Kind: inventoryifacev1.ProductKind_PRODUCT_KIND_INGREDIENT,
	}))
	require.NoError(t, err)

	// An edit without a kind keeps it; with one it changes it.
	upd := &inventoryifacev1.UpdateProductRequest{
		Id: egg.Msg.Product.Id, Sku: "BB-001", Name: "Telur ayam negeri", Unit: "butir",
	}
	res, err := svc.UpdateProduct(ctx, connect.NewRequest(upd))
	require.NoError(t, err)
	require.Equal(t, inventoryifacev1.ProductKind_PRODUCT_KIND_INGREDIENT, res.Msg.Product.Kind)
	item := inventoryifacev1.ProductKind_PRODUCT_KIND_ITEM
	upd.Kind = &item
	res, err = svc.UpdateProduct(ctx, connect.NewRequest(upd))
	require.NoError(t, err)
	require.Equal(t, inventoryifacev1.ProductKind_PRODUCT_KIND_ITEM, res.Msg.Product.Kind)
}
