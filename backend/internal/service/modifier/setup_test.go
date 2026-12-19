package modifier_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	modsvc "github.com/justmart/backend/internal/service/modifier"
	"github.com/justmart/backend/internal/service/servicetest"
)

// Shared fixtures for the menu options suite (card R6). Engine-agnostic: rows
// go in through GORM on servicetest's DB, the MAIN warehouse is read at runtime.

type env struct {
	svc     *modsvc.ModifierService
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
		svc:     modsvc.NewModifierService(db),
		db:      db,
		ctx:     servicetest.OwnerCtx(context.Background(), ownerID),
		ownerID: ownerID,
		mainWH:  wh.ID,
	}
}

func requireToken(t *testing.T, err error, code connect.Code, token string) {
	t.Helper()
	require.Error(t, err)
	var ce *connect.Error
	require.ErrorAs(t, err, &ce)
	require.Equal(t, code, ce.Code())
	require.Equal(t, token, ce.Message())
}

func (e env) product(t *testing.T, sku, name, unit string, price int64, kind string) string {
	t.Helper()
	p := model.Product{SKU: sku, Name: name, Unit: unit, UnitPrice: price, Active: true, ProductKind: kind}
	require.NoError(t, e.db.Create(&p).Error)
	require.NoError(t, e.db.Create(&model.ProductUnit{ProductID: p.ID, Name: unit, Factor: 1, IsBase: true, SellPrice: price, Sellable: kind == common.ProductKindItem, Active: true}).Error)
	return p.ID
}

func (e env) dish(t *testing.T, sku, name string, price int64) string {
	return e.product(t, sku, name, "porsi", price, common.ProductKindItem)
}

func (e env) ingredient(t *testing.T, sku, name, unit string) string {
	return e.product(t, sku, name, unit, 0, common.ProductKindIngredient)
}

// lot receives qty base units at cost per base unit into MAIN.
func (e env) lot(t *testing.T, productID string, qty int32, cost int64) {
	t.Helper()
	b := model.Batch{ProductID: productID, BatchNumber: "L", ExpiryDate: common.NoExpiryDate, ExpirySource: common.ExpirySourceNone,
		CostPrice: cost, ReceivedAt: time.Now().AddDate(0, 0, -1)}
	require.NoError(t, e.db.Create(&b).Error)
	require.NoError(t, e.db.Create(&model.StockMovement{BatchID: b.ID, Qty: qty, Type: "PURCHASE", Reason: "test", UserID: e.ownerID, WarehouseID: e.mainWH}).Error)
}

func (e env) group(t *testing.T, product, name string, required bool, max int32) (string, *inventoryifacev1.MenuOptions) {
	t.Helper()
	r, err := e.svc.CreateOptionGroup(e.ctx, connect.NewRequest(&inventoryifacev1.CreateOptionGroupRequest{ProductId: product, Name: name, Required: required, MaxSelect: max}))
	require.NoError(t, err)
	return r.Msg.GroupId, r.Msg.Options
}

func (e env) option(t *testing.T, group, name string, price int64, isDefault bool) (string, *inventoryifacev1.MenuOptions) {
	t.Helper()
	r, err := e.svc.CreateOption(e.ctx, connect.NewRequest(&inventoryifacev1.CreateOptionRequest{GroupId: group, Name: name, PriceDelta: price, IsDefault: isDefault}))
	require.NoError(t, err)
	return r.Msg.OptionId, r.Msg.Options
}

func (e env) get(t *testing.T, product string) *inventoryifacev1.MenuOptions {
	t.Helper()
	r, err := e.svc.GetOptions(e.ctx, connect.NewRequest(&inventoryifacev1.GetOptionsRequest{ProductId: product}))
	require.NoError(t, err)
	return r.Msg.Options
}

func groupNames(o *inventoryifacev1.MenuOptions) []string {
	out := []string{}
	for _, g := range o.Groups {
		out = append(out, g.Name)
	}
	return out
}

func defaultsOf(o *inventoryifacev1.MenuOptions, groupID string) []string {
	out := []string{}
	for _, g := range o.Groups {
		if g.Id != groupID {
			continue
		}
		for _, op := range g.Options {
			if op.IsDefault {
				out = append(out, op.Name)
			}
		}
	}
	return out
}
