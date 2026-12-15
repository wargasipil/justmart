package category_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
	catsvc "github.com/justmart/backend/internal/service/category"
	"github.com/justmart/backend/internal/service/servicetest"
)

// Shared fixtures for the category suite. Engine-agnostic: everything goes
// through servicetest, so the same files run on SQLite (`make test-unit`) and
// on Postgres (`make test-unit-postgres`).

type env struct {
	svc     *catsvc.CategoryService
	db      *gorm.DB
	ctx     context.Context // OWNER, a real users row (created_by is an FK)
	ownerID string
}

func newEnv(t *testing.T) env {
	t.Helper()
	db, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, db, cfg)
	return env{
		svc:     catsvc.NewCategoryService(db),
		db:      db,
		ctx:     servicetest.OwnerCtx(context.Background(), ownerID),
		ownerID: ownerID,
	}
}

// requireToken asserts a connect error carries the given code + stable token
// message (the contract the frontends' server-error catalogs rely on).
func requireToken(t *testing.T, err error, code connect.Code, token string) {
	t.Helper()
	require.Error(t, err)
	var ce *connect.Error
	require.ErrorAs(t, err, &ce)
	require.Equal(t, code, ce.Code())
	require.Equal(t, token, ce.Message())
}

func (e env) create(t *testing.T, name, parentID string) *inventoryifacev1.Category {
	t.Helper()
	resp, err := e.svc.CreateCategory(e.ctx, connect.NewRequest(&inventoryifacev1.CreateCategoryRequest{
		Name: name, ParentId: parentID,
	}))
	require.NoError(t, err)
	return resp.Msg.Category
}

func (e env) archive(t *testing.T, id string) {
	t.Helper()
	_, err := e.svc.ArchiveCategory(e.ctx, connect.NewRequest(&inventoryifacev1.ArchiveCategoryRequest{Id: id}))
	require.NoError(t, err)
}

// product inserts a bare products row in categoryID (no units/prices — the
// category service only counts rows).
func (e env) product(t *testing.T, sku, categoryID string, active bool) {
	t.Helper()
	p := model.Product{SKU: sku, Name: sku, Unit: "pcs", UnitPrice: 1000, Active: true, CategoryID: &categoryID}
	require.NoError(t, e.db.Create(&p).Error)
	if !active {
		require.NoError(t, e.db.Model(&p).Update("active", false).Error)
	}
}

const unknownID = "00000000-0000-4000-8000-000000000000"
