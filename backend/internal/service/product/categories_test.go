package product_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
	catsvc "github.com/justmart/backend/internal/service/category"
	productsvc "github.com/justmart/backend/internal/service/product"
	"github.com/justmart/backend/internal/service/servicetest"
)

// Products in categories: CreateProduct / UpdateProduct / ListProducts /
// GetProductsSummary. Engine-agnostic.

type catEnv struct {
	svc  *productsvc.ProductService
	cats *catsvc.CategoryService
	db   *gorm.DB
	ctx  context.Context
}

func newCatEnv(t *testing.T) catEnv {
	t.Helper()
	db, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, db, cfg)
	return catEnv{
		db:   db,
		svc:  productsvc.NewProductService(db),
		cats: catsvc.NewCategoryService(db),
		ctx:  servicetest.OwnerCtx(context.Background(), ownerID),
	}
}

func (e catEnv) category(t *testing.T, name, parentID string) string {
	t.Helper()
	resp, err := e.cats.CreateCategory(e.ctx, connect.NewRequest(&inventoryifacev1.CreateCategoryRequest{
		Name: name, ParentId: parentID,
	}))
	require.NoError(t, err)
	return resp.Msg.Category.Id
}

func (e catEnv) productIn(t *testing.T, sku, categoryID string) (*inventoryifacev1.Product, error) {
	t.Helper()
	resp, err := e.svc.CreateProduct(e.ctx, connect.NewRequest(&inventoryifacev1.CreateProductRequest{
		Sku: sku, Name: sku, Unit: "tablet", UnitPrice: 1000, CategoryId: categoryID,
	}))
	if err != nil {
		return nil, err
	}
	return resp.Msg.Product, nil
}

// update re-saves the product's base fields; category is the OPTIONAL field
// (nil = not sent, as by a client that predates categories).
func (e catEnv) update(t *testing.T, p *inventoryifacev1.Product, category *string) (*inventoryifacev1.Product, error) {
	t.Helper()
	resp, err := e.svc.UpdateProduct(e.ctx, connect.NewRequest(&inventoryifacev1.UpdateProductRequest{
		Id: p.Id, Sku: p.Sku, Name: p.Name, Unit: "tablet", UnitPrice: 1000, CategoryId: category,
	}))
	if err != nil {
		return nil, err
	}
	return resp.Msg.Product, nil
}

func TestCreateProduct_InCategory(t *testing.T) {
	t.Parallel()
	e := newCatEnv(t)
	cat := e.category(t, "Vitamin", "")

	p, err := e.productIn(t, "VIT-1", cat)
	require.NoError(t, err)
	require.Equal(t, cat, p.CategoryId)

	got, err := e.svc.GetProduct(e.ctx, connect.NewRequest(&inventoryifacev1.GetProductRequest{Id: p.Id}))
	require.NoError(t, err)
	require.Equal(t, cat, got.Msg.Product.CategoryId)

	plain, err := e.productIn(t, "PLAIN-1", "")
	require.NoError(t, err)
	require.Empty(t, plain.CategoryId)
}

func TestCreateProduct_CategoryMustBeActive(t *testing.T) {
	t.Parallel()
	e := newCatEnv(t)
	cat := e.category(t, "Lama", "")
	_, err := e.cats.ArchiveCategory(e.ctx, connect.NewRequest(&inventoryifacev1.ArchiveCategoryRequest{Id: cat}))
	require.NoError(t, err)

	_, err = e.productIn(t, "X-1", cat)
	requireCategoryToken(t, err, connect.CodeFailedPrecondition, "category.archived")

	_, err = e.productIn(t, "X-2", "00000000-0000-4000-8000-000000000000")
	requireCategoryToken(t, err, connect.CodeNotFound, "category.not_found")
}

// The field is OPTIONAL on update: not sending it (an old client) must keep
// the category, "" clears it, an id moves it.
func TestUpdateProduct_CategoryOptional(t *testing.T) {
	t.Parallel()
	e := newCatEnv(t)
	a := e.category(t, "Vitamin", "")
	b := e.category(t, "Suplemen", "")
	p, err := e.productIn(t, "VIT-2", a)
	require.NoError(t, err)

	got, err := e.update(t, p, nil)
	require.NoError(t, err)
	require.Equal(t, a, got.CategoryId, "an omitted category_id must not clear it")

	got, err = e.update(t, p, proto.String(b))
	require.NoError(t, err)
	require.Equal(t, b, got.CategoryId)

	got, err = e.update(t, p, proto.String(""))
	require.NoError(t, err)
	require.Empty(t, got.CategoryId)
}

// Moving INTO an archived category is refused, but a product already sitting
// in one stays editable (only a change is checked).
func TestUpdateProduct_ArchivedCategory(t *testing.T) {
	t.Parallel()
	e := newCatEnv(t)
	a := e.category(t, "Vitamin", "")
	gone := e.category(t, "Lama", "")
	_, err := e.cats.ArchiveCategory(e.ctx, connect.NewRequest(&inventoryifacev1.ArchiveCategoryRequest{Id: gone}))
	require.NoError(t, err)

	p, err := e.productIn(t, "VIT-3", a)
	require.NoError(t, err)
	_, err = e.update(t, p, proto.String(gone))
	requireCategoryToken(t, err, connect.CodeFailedPrecondition, "category.archived")

	// ArchiveCategory refuses while a holds a product, so archive it at the
	// row (the state an older data set or a future rule could produce):
	// re-saving the product with the same category must still work.
	require.NoError(t, e.db.Model(&model.Category{}).Where("id = ?", a).Update("active", false).Error)
	got, err := e.update(t, p, proto.String(a))
	require.NoError(t, err)
	require.Equal(t, a, got.CategoryId)
	_, err = e.update(t, p, nil)
	require.NoError(t, err)
}

// A group's filter covers its own products AND its sub-categories'; a
// sub-category's covers only itself. The summary honors the same filter.
func TestListProducts_CategoryFilter(t *testing.T) {
	t.Parallel()
	e := newCatEnv(t)
	g := e.category(t, "Obat bebas", "")
	sub := e.category(t, "Batuk", g)
	other := e.category(t, "Alat kesehatan", "")
	for sku, cat := range map[string]string{"G-1": g, "S-1": sub, "S-2": sub, "O-1": other, "N-1": ""} {
		_, err := e.productIn(t, sku, cat)
		require.NoError(t, err)
	}

	count := func(cat string) int32 {
		resp, err := e.svc.ListProducts(e.ctx, connect.NewRequest(&inventoryifacev1.ListProductsRequest{CategoryId: cat}))
		require.NoError(t, err)
		require.Len(t, resp.Msg.Products, int(resp.Msg.Total))
		return resp.Msg.Total
	}
	require.EqualValues(t, 3, count(g))
	require.EqualValues(t, 2, count(sub))
	require.EqualValues(t, 1, count(other))
	require.EqualValues(t, 5, count(""))

	_, err := e.svc.GetProductsSummary(e.ctx, connect.NewRequest(&inventoryifacev1.GetProductsSummaryRequest{CategoryId: g}))
	require.NoError(t, err)
}

func requireCategoryToken(t *testing.T, err error, code connect.Code, token string) {
	t.Helper()
	require.Error(t, err)
	var ce *connect.Error
	require.ErrorAs(t, err, &ce)
	require.Equal(t, code, ce.Code())
	require.Equal(t, token, ce.Message())
}
