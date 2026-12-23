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

// A search whose text IS a product's SKU lists that product first, whatever the names of the products whose SKU or
// name merely contains it: the till asks here for a scanned SKU beyond the products it loaded, on one short page.
// acceptance: POS-26
func TestListProducts_AnExactSkuComesFirst(t *testing.T) {
	t.Parallel()
	gormDB, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	svc := productsvc.NewProductService(gormDB)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)

	seedProduct(t, svc, ctx, "TLA-001-01601", "Alkohol 70%", 1000)
	seedProduct(t, svc, ctx, "TLA-001-01602", "Betadine", 1000)
	exact := seedProduct(t, svc, ctx, "TLA-001-0160", "Zinc 20 mg", 1000)
	seedProduct(t, svc, ctx, "X-1", "Kasa TLA-001-0160 steril", 1000)

	resp, err := svc.ListProducts(ctx, connect.NewRequest(&inventoryifacev1.ListProductsRequest{Query: "tla-001-0160", Limit: 1}))
	require.NoError(t, err)
	require.Equal(t, int32(4), resp.Msg.Total, "the filter is unchanged: every product holding the text")
	require.Len(t, resp.Msg.Products, 1)
	require.Equal(t, exact, resp.Msg.Products[0].Id, "the exact SKU (any case) first, though its name sorts last")

	// The rest by name; without a query, by name.
	resp, err = svc.ListProducts(ctx, connect.NewRequest(&inventoryifacev1.ListProductsRequest{Query: "TLA-001-0160", Limit: 10}))
	require.NoError(t, err)
	var names []string
	for _, p := range resp.Msg.Products {
		names = append(names, p.Name)
	}
	require.Equal(t, []string{"Zinc 20 mg", "Alkohol 70%", "Betadine", "Kasa TLA-001-0160 steril"}, names)
	resp, err = svc.ListProducts(ctx, connect.NewRequest(&inventoryifacev1.ListProductsRequest{Limit: 10}))
	require.NoError(t, err)
	require.Equal(t, "Alkohol 70%", resp.Msg.Products[0].Name)
}
