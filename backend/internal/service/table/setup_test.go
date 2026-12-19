package table_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	salesvc "github.com/justmart/backend/internal/service/sale"
	"github.com/justmart/backend/internal/service/servicetest"
	tablesvc "github.com/justmart/backend/internal/service/table"
)

// Shared fixtures for Meja (card R7). Engine-agnostic: rows go in through
// GORM on servicetest's DB, the MAIN warehouse is read at runtime.

type env struct {
	svc     *tablesvc.TableService
	sales   *salesvc.SaleService
	db      *gorm.DB
	ctx     context.Context
	ownerID string
	mainWH  string
}

func newEnv(t *testing.T) env {
	t.Helper()
	db, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, db, cfg)
	require.NoError(t, common.SetBussinessType(context.Background(), db, common.BussinessTypeRestaurant))
	var wh model.Warehouse
	require.NoError(t, db.Where("is_default = ?", true).First(&wh).Error)
	sales := salesvc.NewSaleService(db, cfg.Printer)
	return env{
		svc:     tablesvc.NewTableService(db, sales),
		sales:   sales,
		db:      db,
		ctx:     servicetest.OwnerCtx(context.Background(), ownerID),
		ownerID: ownerID,
		mainWH:  wh.ID,
	}
}

func tokenOf(err error) string {
	var ce *connect.Error
	if errors.As(err, &ce) {
		return ce.Message()
	}
	return ""
}

func (e env) area(t *testing.T, name string) string {
	t.Helper()
	r, err := e.svc.CreateArea(e.ctx, connect.NewRequest(&posifacev1.CreateAreaRequest{Name: name}))
	require.NoError(t, err)
	return r.Msg.Area.Id
}

func (e env) table(t *testing.T, area, name string, seats int32) string {
	t.Helper()
	r, err := e.svc.CreateTable(e.ctx, connect.NewRequest(&posifacev1.CreateTableRequest{AreaId: area, Name: name, Seats: seats}))
	require.NoError(t, err)
	return r.Msg.Table.Id
}

// dish is a menu item with stock in MAIN.
func (e env) dish(t *testing.T, sku string, price int64) string {
	t.Helper()
	p := model.Product{SKU: sku, Name: "Menu " + sku, Unit: "porsi", UnitPrice: price, Active: true, ProductKind: common.ProductKindItem}
	require.NoError(t, e.db.Create(&p).Error)
	require.NoError(t, e.db.Create(&model.ProductUnit{ProductID: p.ID, Name: "porsi", Factor: 1, IsBase: true, SellPrice: price, Sellable: true, Active: true}).Error)
	b := model.Batch{ProductID: p.ID, BatchNumber: "L", ExpiryDate: common.NoExpiryDate, ExpirySource: common.ExpirySourceNone, CostPrice: 1_000, ReceivedAt: time.Now().AddDate(0, 0, -1)}
	require.NoError(t, e.db.Create(&b).Error)
	require.NoError(t, e.db.Create(&model.StockMovement{BatchID: b.ID, Qty: 500, Type: "PURCHASE", Reason: "test", UserID: e.ownerID, WarehouseID: e.mainWH}).Error)
	return p.ID
}

func (e env) open(t *testing.T, tableID string, guests int32) *posifacev1.OpenTableResponse {
	t.Helper()
	r, err := e.svc.OpenTable(e.ctx, connect.NewRequest(&posifacev1.OpenTableRequest{TableId: tableID, GuestCount: guests}))
	require.NoError(t, err)
	return r.Msg
}

func (e env) add(t *testing.T, ctx context.Context, saleID, productID string, qty int32) *posifacev1.Sale {
	t.Helper()
	r, err := e.sales.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: saleID, ProductId: productID, Qty: qty}))
	require.NoError(t, err)
	return r.Msg.Sale
}

func (e env) get(t *testing.T, tableID string) *posifacev1.GetTableResponse {
	t.Helper()
	r, err := e.svc.GetTable(e.ctx, connect.NewRequest(&posifacev1.GetTableRequest{TableId: tableID}))
	require.NoError(t, err)
	return r.Msg
}

// waiter is a Pelayan of MAIN.
func (e env) waiter(t *testing.T) (string, context.Context) {
	t.Helper()
	u := model.User{Email: "pelayan@test.local", Name: "Andi", PasswordHash: "x", Role: common.RoleWaiter, Active: true}
	require.NoError(t, e.db.Create(&u).Error)
	return u.ID, servicetest.CtxInWarehouse(context.Background(), common.RoleWaiter, u.ID, e.mainWH)
}

func qtyOf(s *posifacev1.Sale) int32 {
	var n int32
	for _, it := range s.Items {
		n += it.Qty
	}
	return n
}
