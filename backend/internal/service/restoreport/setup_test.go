package restoreport_test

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
	"github.com/justmart/backend/internal/service/restoreport"
	salesvc "github.com/justmart/backend/internal/service/sale"
	"github.com/justmart/backend/internal/service/servicetest"
)

// Shared fixtures for the restaurant reports (card R10). Engine-agnostic:
// orders go through the real SaleService (so their HPP is the stock movements
// the sale drew), the rest through GORM; MAIN is read at runtime.

type env struct {
	svc     *restoreport.RestoReportService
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
	return env{
		svc:     restoreport.NewRestoReportService(db),
		sales:   salesvc.NewSaleService(db, cfg.Printer),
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

func (e env) category(t *testing.T, name string, targetBP int32) string {
	t.Helper()
	c := model.Category{Name: name, Active: true, FoodCostTargetBP: targetBP}
	require.NoError(t, e.db.Create(&c).Error)
	return c.ID
}

// dish is a menu item at price whose lot cost cost per portion, in MAIN.
func (e env) dish(t *testing.T, name, categoryID string, price, cost int64) string {
	t.Helper()
	p := model.Product{SKU: "SKU-" + name, Name: name, Unit: "porsi", UnitPrice: price, Active: true, ProductKind: common.ProductKindItem}
	if categoryID != "" {
		p.CategoryID = &categoryID
	}
	require.NoError(t, e.db.Create(&p).Error)
	require.NoError(t, e.db.Create(&model.ProductUnit{ProductID: p.ID, Name: "porsi", Factor: 1, IsBase: true, SellPrice: price, Sellable: true, Active: true}).Error)
	b := model.Batch{ProductID: p.ID, BatchNumber: "L-" + name, ExpiryDate: common.NoExpiryDate, ExpirySource: common.ExpirySourceNone, CostPrice: cost, ReceivedAt: time.Now().AddDate(0, 0, -1)}
	require.NoError(t, e.db.Create(&b).Error)
	require.NoError(t, e.db.Create(&model.StockMovement{BatchID: b.ID, Qty: 500, Type: "PURCHASE", Reason: "test", UserID: e.ownerID, WarehouseID: e.mainWH}).Error)
	return p.ID
}

// ingredient is a bahan baku with qty base units in MAIN (negative = a
// deficit) and its own minimum.
func (e env) ingredient(t *testing.T, name, unit string, qty, minStock int64) string {
	t.Helper()
	p := model.Product{SKU: "ING-" + name, Name: name, Unit: unit, Active: true, ProductKind: common.ProductKindIngredient, MinStock: minStock}
	require.NoError(t, e.db.Create(&p).Error)
	b := model.Batch{ProductID: p.ID, BatchNumber: "I-" + name, ExpiryDate: common.NoExpiryDate, ExpirySource: common.ExpirySourceNone, CostPrice: 10, ReceivedAt: time.Now().AddDate(0, 0, -1)}
	require.NoError(t, e.db.Create(&b).Error)
	require.NoError(t, e.db.Create(&model.StockMovement{BatchID: b.ID, Qty: int32(qty), Type: "ADJUSTMENT", Reason: "test", UserID: e.ownerID, WarehouseID: e.mainWH}).Error)
	return p.ID
}

func (e env) channel(t *testing.T, name string, commissionBP int32) string {
	t.Helper()
	acc := model.FinancialAccount{Type: "EWALLET", Name: "Dompet " + name, Status: "ACTIVE", CreatedBy: e.ownerID}
	require.NoError(t, e.db.Create(&acc).Error)
	ch := model.SalesChannel{WarehouseID: e.mainWH, Name: name, RoundTo: 1, CommissionBP: commissionBP, AccountID: &acc.ID, Enabled: true, Active: true}
	require.NoError(t, e.db.Create(&ch).Error)
	return ch.ID
}

func (e env) table(t *testing.T, name string) string {
	t.Helper()
	a := model.TableArea{WarehouseID: e.mainWH, Name: "Area " + name, Active: true}
	require.NoError(t, e.db.Create(&a).Error)
	tb := model.DiningTable{WarehouseID: e.mainWH, AreaID: a.ID, Name: name, Active: true}
	require.NoError(t, e.db.Create(&tb).Error)
	return tb.ID
}

func (e env) user(t *testing.T, role, name string) string {
	t.Helper()
	u := model.User{Email: name + "@test.local", Name: name, PasswordHash: "x", Role: role, Active: true}
	require.NoError(t, e.db.Create(&u).Error)
	return u.ID
}

type dishQty struct {
	product string
	qty     int32
}

// orderOpt says how an order is taken.
type orderOpt struct {
	kind    posifacev1.OrderType
	channel string
	table   string
	waiter  string
	at      time.Time // when it was completed (zero = now)
}

// order takes, completes and dates an order; it returns the sale.
func (e env) order(t *testing.T, o orderOpt, dishes ...dishQty) *posifacev1.Sale {
	t.Helper()
	st, err := e.sales.StartSale(e.ctx, connect.NewRequest(&posifacev1.StartSaleRequest{}))
	require.NoError(t, err)
	id := st.Msg.Sale.Id
	for _, d := range dishes {
		_, err := e.sales.AddItem(e.ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: id, ProductId: d.product, Qty: d.qty}))
		require.NoError(t, err)
	}
	info := &posifacev1.SetOrderInfoRequest{SaleId: id, OrderType: o.kind}
	if o.channel != "" {
		info.ChannelId = &o.channel
	}
	if o.kind != posifacev1.OrderType_ORDER_TYPE_UNSPECIFIED || o.channel != "" {
		_, err = e.sales.SetOrderInfo(e.ctx, connect.NewRequest(info))
		require.NoError(t, err)
	}
	r, err := e.sales.CompleteSale(e.ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: id, PaymentSource: posifacev1.PaymentSource_PAYMENT_SOURCE_CASH, PaidAmount: 10_000_000}))
	require.NoError(t, err)
	up := map[string]any{}
	if o.table != "" {
		up["table_id"] = o.table
	}
	if o.waiter != "" {
		up["waiter_user_id"] = o.waiter
	}
	if !o.at.IsZero() {
		up["completed_at"] = o.at
		up["created_at"] = o.at
	}
	if len(up) > 0 {
		require.NoError(t, e.db.Model(&model.Sale{}).Where("id = ?", id).Updates(up).Error)
	}
	return r.Msg.Sale
}

// today is [local midnight, next midnight).
func today() (int64, int64) {
	n := time.Now()
	d := time.Date(n.Year(), n.Month(), n.Day(), 0, 0, 0, 0, time.Local)
	return d.Unix(), d.AddDate(0, 0, 1).Unix()
}

func (e env) report(t *testing.T, view posifacev1.RestoReportView) *posifacev1.GetRestoReportResponse {
	t.Helper()
	from, to := today()
	r, err := e.svc.GetRestoReport(e.ctx, connect.NewRequest(&posifacev1.GetRestoReportRequest{FromUnix: from, ToUnix: to, View: view}))
	require.NoError(t, err)
	return r.Msg
}

func rowOf(rows []*posifacev1.RestoReportRow, key string) *posifacev1.RestoReportRow {
	for _, r := range rows {
		if r.Key == key {
			return r
		}
	}
	return nil
}
