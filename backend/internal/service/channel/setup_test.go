package channel_test

import (
	"context"
	"errors"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	channelsvc "github.com/justmart/backend/internal/service/channel"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/servicetest"
)

// Shared fixtures for Saluran penjualan (card R9). Engine-agnostic: rows go
// in through GORM on servicetest's DB, the MAIN warehouse is read at runtime.

type env struct {
	svc     *channelsvc.ChannelService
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
		svc:     channelsvc.NewChannelService(db),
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

// account makes a Keuangan account.
func (e env) account(t *testing.T, name string) string {
	t.Helper()
	a := model.FinancialAccount{Type: "EWALLET", Name: name, Status: "ACTIVE", CreatedBy: e.ownerID}
	require.NoError(t, e.db.Create(&a).Error)
	return a.ID
}

// channel adds a channel paying into a new wallet.
func (e env) channel(t *testing.T, name string, markupBP, commissionBP int32, fee int64) *posifacev1.SalesChannel {
	t.Helper()
	r, err := e.svc.CreateChannel(e.ctx, connect.NewRequest(&posifacev1.CreateChannelRequest{Channel: &posifacev1.ChannelInput{
		Name: name, MarkupBp: markupBP, CommissionBp: commissionBP, CommissionFee: fee, NewAccount: true, Enabled: true,
	}}))
	require.NoError(t, err)
	return r.Msg.Channel
}

// menuItem makes a sellable product with its base unit at price.
func (e env) menuItem(t *testing.T, sku string, price int64) string {
	t.Helper()
	p := model.Product{SKU: sku, Name: "Menu " + sku, Unit: "porsi", UnitPrice: price, Active: true}
	require.NoError(t, e.db.Create(&p).Error)
	require.NoError(t, e.db.Create(&model.ProductUnit{ProductID: p.ID, Name: "porsi", Factor: 1, IsBase: true, SellPrice: price, Sellable: true}).Error)
	return p.ID
}
