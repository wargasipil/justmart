package sale_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/finance"
	salesvc "github.com/justmart/backend/internal/service/sale"
)

// Credit sales ("Tempo / Belum lunas") test fixtures.

const (
	cash    = posifacev1.PaymentSource_PAYMENT_SOURCE_CASH
	nonCash = posifacev1.PaymentSource_PAYMENT_SOURCE_NON_CASH
)

// creditFixture is a shop with a 10_000 product in stock, a customer, and a
// cash takings account on MAIN.
type creditFixture struct {
	svc      *salesvc.SaleService
	ctx      context.Context
	db       *gorm.DB
	ownerID  string
	product  string
	customer string
	kas      string
}

func newCreditFixture(t *testing.T) *creditFixture {
	t.Helper()
	svc, ctx, db, ownerID := newSaleSvc(t)
	f := &creditFixture{svc: svc, ctx: ctx, db: db, ownerID: ownerID}
	f.kas = seedTakingsAccount(t, db, ownerID, "Kas", "cash_account_id")
	f.product = seedProduct(t, db, "cr-1", "Vitamin", 10_000)
	seedStock(t, db, f.product, ownerID, 500)
	f.customer = seedCustomer(t, db, "Bu Ani")
	return f
}

// draft opens a draft of qty × 10_000, with the customer when withCustomer.
func (f *creditFixture) draft(t *testing.T, qty int32, customerID string) string {
	t.Helper()
	id := startDraft(t, f.svc, f.ctx)
	_, err := f.svc.AddItem(f.ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: id, ProductId: f.product, Qty: qty}))
	require.NoError(t, err)
	if customerID != "" {
		_, err = f.svc.SetSaleCustomer(f.ctx, connect.NewRequest(&posifacev1.SetSaleCustomerRequest{SaleId: id, CustomerId: customerID}))
		require.NoError(t, err)
	}
	return id
}

// credit completes a credit sale of qty × 10_000 for customerID, due in
// dueDays, with a cash down payment.
func (f *creditFixture) credit(t *testing.T, qty int32, customerID string, dueDays int, down int64) *posifacev1.Sale {
	t.Helper()
	id := f.draft(t, qty, customerID)
	req := &posifacev1.CompleteSaleRequest{SaleId: id, IsCredit: true, DueDate: dateIn(dueDays), DownPayment: down}
	if down > 0 {
		req.PaymentSource, req.PaidAmount = cash, down
	}
	resp, err := f.svc.CompleteSale(f.ctx, connect.NewRequest(req))
	require.NoError(t, err)
	return resp.Msg.Sale
}

// cashSale completes a sale paid in full at the till.
func (f *creditFixture) cashSale(t *testing.T, qty int32, customerID string) *posifacev1.Sale {
	t.Helper()
	id := f.draft(t, qty, customerID)
	resp, err := f.svc.CompleteSale(f.ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{
		SaleId: id, PaymentSource: cash, PaidAmount: int64(qty) * 10_000}))
	require.NoError(t, err)
	return resp.Msg.Sale
}

func (f *creditFixture) receive(t *testing.T, req *posifacev1.ReceiveSalePaymentRequest) (*posifacev1.Sale, error) {
	t.Helper()
	resp, err := f.svc.ReceiveSalePayment(f.ctx, connect.NewRequest(req))
	if err != nil {
		return nil, err
	}
	return resp.Msg.Sale, nil
}

func (f *creditFixture) get(t *testing.T, id string) *posifacev1.Sale {
	t.Helper()
	resp, err := f.svc.GetSale(f.ctx, connect.NewRequest(&posifacev1.GetSaleRequest{Id: id}))
	require.NoError(t, err)
	return resp.Msg.Sale
}

// bank creates a BANK account (not a takings account).
func (f *creditFixture) bank(t *testing.T, name string) string {
	t.Helper()
	acc := model.FinancialAccount{Type: "BANK", Name: name, AccountNumber: "123", Status: "ACTIVE", CreatedBy: f.ownerID}
	require.NoError(t, f.db.Create(&acc).Error)
	return acc.ID
}

// backdate moves a completed sale's completion (and creation) n days back.
func (f *creditFixture) backdate(t *testing.T, saleID string, n int) {
	t.Helper()
	at := time.Now().AddDate(0, 0, -n)
	require.NoError(t, f.db.Model(&model.Sale{}).Where("id = ?", saleID).
		Updates(map[string]any{"completed_at": at, "created_at": at}).Error)
}

// applyFinance runs Keuangan's handlers over every money event still in the
// outbox, the way the bus would.
func (f *creditFixture) applyFinance(t *testing.T) {
	t.Helper()
	reg := events.NewRegistry()
	finance.NewFinanceService(f.db).RegisterEventHandlers(reg)
	var rows []events.Outbox
	require.NoError(t, f.db.Where("topic IN ?", []string{events.TopicSaleCompleted, events.TopicSaleRefunded,
		events.TopicSalePaymentReceived}).Order("id").Find(&rows).Error)
	for _, r := range rows {
		_, err := reg.Apply(context.Background(), f.db, finance.SubscriberName, r.ID)
		require.NoError(t, err)
	}
}

type entryRow struct {
	Kind          string
	Amount        int64
	SaleID        *string
	SalePaymentID *string
}

func (f *creditFixture) entries(t *testing.T, accountID string) []entryRow {
	t.Helper()
	var rows []model.FinancialAccountEntry
	require.NoError(t, f.db.Where("account_id = ?", accountID).Order("seq").Find(&rows).Error)
	out := make([]entryRow, len(rows))
	for i, r := range rows {
		out[i] = entryRow{Kind: r.Kind, Amount: r.Amount, SaleID: r.SaleID, SalePaymentID: r.SalePaymentID}
	}
	return out
}

func (f *creditFixture) balance(t *testing.T, accountID string) int64 {
	t.Helper()
	var acc model.FinancialAccount
	require.NoError(t, f.db.Where("id = ?", accountID).First(&acc).Error)
	return acc.Balance
}
