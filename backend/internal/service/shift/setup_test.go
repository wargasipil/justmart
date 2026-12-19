package shift_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/finance"
	salesvc "github.com/justmart/backend/internal/service/sale"
	"github.com/justmart/backend/internal/service/servicetest"
	"github.com/justmart/backend/internal/service/shift"
)

type env struct {
	db      *gorm.DB
	svc     *shift.ShiftService
	sales   *salesvc.SaleService
	fin     *finance.FinanceService
	ctx     context.Context
	ownerID string
	wh      string
	n       int
}

func newEnv(t *testing.T) *env {
	t.Helper()
	db, cfg := servicetest.New(t)
	owner := servicetest.EnsureOwner(t, db, cfg)
	var wh model.Warehouse
	require.NoError(t, db.Where("is_default").First(&wh).Error)
	return &env{
		db: db, svc: shift.NewShiftService(db), sales: salesvc.NewSaleService(db, cfg.Printer),
		fin: finance.NewFinanceService(db), ctx: servicetest.OwnerCtx(context.Background(), owner),
		ownerID: owner, wh: wh.ID,
	}
}

func requireToken(t *testing.T, err error, code connect.Code, token string) {
	t.Helper()
	require.Error(t, err)
	require.Equal(t, code, connect.CodeOf(err), err.Error())
	var ce *connect.Error
	require.True(t, errors.As(err, &ce))
	require.Equal(t, token, ce.Message())
}

// drawer is the warehouse's first drawer (Laci 1, made on first ask).
func (e *env) drawer(t *testing.T) *posifacev1.CashDrawer {
	t.Helper()
	res, err := e.svc.GetCurrentShift(e.ctx, connect.NewRequest(&posifacev1.GetCurrentShiftRequest{}))
	require.NoError(t, err)
	return res.Msg.Drawer
}

func (e *env) open(t *testing.T, cash int64) *posifacev1.Shift {
	t.Helper()
	res, err := e.svc.OpenShift(e.ctx, connect.NewRequest(&posifacev1.OpenShiftRequest{DrawerId: e.drawer(t).Id, OpeningCash: cash}))
	require.NoError(t, err)
	return res.Msg.Shift
}

func (e *env) move(t *testing.T, shiftID string, in bool, amount int64, note string) *posifacev1.Shift {
	t.Helper()
	dir := posifacev1.CashMoveDirection_CASH_MOVE_DIRECTION_OUT
	if in {
		dir = posifacev1.CashMoveDirection_CASH_MOVE_DIRECTION_IN
	}
	res, err := e.svc.RecordCashMove(e.ctx, connect.NewRequest(&posifacev1.RecordCashMoveRequest{ShiftId: shiftID, Direction: dir, Amount: amount, Note: note}))
	require.NoError(t, err)
	return res.Msg.Shift
}

func (e *env) get(t *testing.T, id string) *posifacev1.Shift {
	t.Helper()
	res, err := e.svc.GetShift(e.ctx, connect.NewRequest(&posifacev1.GetShiftRequest{Id: id}))
	require.NoError(t, err)
	return res.Msg.Shift
}

// product seeds a product of the given price with plenty of stock in MAIN.
func (e *env) product(t *testing.T, price int64) string {
	t.Helper()
	e.n++
	p := model.Product{SKU: "SH-" + string(rune('A'+e.n)), Name: "Barang " + string(rune('A'+e.n)), Unit: "pcs", UnitPrice: price, Active: true}
	require.NoError(t, e.db.Create(&p).Error)
	require.NoError(t, e.db.Create(&model.ProductUnit{ProductID: p.ID, Name: "pcs", Factor: 1, IsBase: true, SellPrice: price, Sellable: true}).Error)
	b := model.Batch{ProductID: p.ID, BatchNumber: "B-" + p.SKU, ExpiryDate: time.Date(2099, 12, 31, 0, 0, 0, 0, time.UTC), CostPrice: 100, ReceivedAt: time.Now()}
	require.NoError(t, e.db.Create(&b).Error)
	require.NoError(t, e.db.Create(&model.StockMovement{BatchID: b.ID, Qty: 1000, Type: "PURCHASE", Reason: "opening", UserID: e.ownerID, WarehouseID: e.wh}).Error)
	return p.ID
}

// sell completes a sale of qty x a fresh product of price, paid with src, on
// shiftID ("" = no shift). Returns the sale.
func (e *env) sell(t *testing.T, shiftID string, price int64, qty int32, src posifacev1.PaymentSource) *posifacev1.Sale {
	t.Helper()
	pid := e.product(t, price)
	start, err := e.sales.StartSale(e.ctx, connect.NewRequest(&posifacev1.StartSaleRequest{}))
	require.NoError(t, err)
	_, err = e.sales.AddItem(e.ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: start.Msg.Sale.Id, ProductId: pid, Qty: qty}))
	require.NoError(t, err)
	res, err := e.sales.CompleteSale(e.ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{
		SaleId: start.Msg.Sale.Id, PaymentSource: src, PaidAmount: price * int64(qty), ShiftId: shiftID,
	}))
	require.NoError(t, err)
	return res.Msg.Sale
}

// cashAccount makes a cash account and sets it as the warehouse's cash
// takings account.
func (e *env) cashAccount(t *testing.T) string {
	t.Helper()
	acc, err := e.fin.CreateAccount(e.ctx, connect.NewRequest(&financeifacev1.CreateAccountRequest{Type: financeifacev1.AccountType_ACCOUNT_TYPE_CASH, Name: "Kas laci"}))
	require.NoError(t, err)
	_, err = e.fin.SetWarehouseAccounts(e.ctx, connect.NewRequest(&financeifacev1.SetWarehouseAccountsRequest{WarehouseId: e.wh, CashAccountId: acc.Msg.Account.Id}))
	require.NoError(t, err)
	return acc.Msg.Account.Id
}

// applyEvents applies every outbox row to Keuangan, as the bus would.
func (e *env) applyEvents(t *testing.T) {
	t.Helper()
	reg := events.NewRegistry()
	e.fin.RegisterEventHandlers(reg)
	var rows []events.Outbox
	require.NoError(t, e.db.Where("topic IN ?", []string{events.TopicShiftCashMoved, events.TopicShiftClosed, events.TopicSaleCompleted, events.TopicSaleRefunded}).
		Order("id").Find(&rows).Error)
	for _, r := range rows {
		_, err := reg.Apply(context.Background(), e.db, finance.SubscriberName, r.ID)
		require.NoError(t, err)
	}
}

// entries lists the account's entries of a kind.
func (e *env) entries(t *testing.T, accountID, kind string) []model.FinancialAccountEntry {
	t.Helper()
	var es []model.FinancialAccountEntry
	require.NoError(t, e.db.Where("account_id = ? AND kind = ?", accountID, kind).Order("seq").Find(&es).Error)
	return es
}

func taking(s *posifacev1.Shift, method string) int64 {
	for _, tk := range s.Takings {
		if tk.Method == method {
			return tk.Amount
		}
	}
	return 0
}

func cash() posifacev1.PaymentSource { return posifacev1.PaymentSource_PAYMENT_SOURCE_CASH }
func nonCash() posifacev1.PaymentSource {
	return posifacev1.PaymentSource_PAYMENT_SOURCE_NON_CASH
}
