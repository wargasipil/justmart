package statement_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/finance"
	productsvc "github.com/justmart/backend/internal/service/product"
	"github.com/justmart/backend/internal/service/purchasing"
	salesvc "github.com/justmart/backend/internal/service/sale"
	"github.com/justmart/backend/internal/service/servicetest"
	"github.com/justmart/backend/internal/service/statement"
	stocksvc "github.com/justmart/backend/internal/service/stock"
	suppliersvc "github.com/justmart/backend/internal/service/supplier"
)

// A shop driven through the REAL services (sales, purchasing, stock,
// Keuangan), with the money events applied the way the bus would. The
// statements are then read back and checked against the records.
type shop struct {
	db       *gorm.DB
	ctx      context.Context
	owner    string
	wh       string
	fin      *finance.FinanceService
	st       *statement.Service
	sales    *salesvc.SaleService
	products *productsvc.ProductService
	sups     *suppliersvc.SupplierService
	pos      *purchasing.PurchaseOrders
	receipts *purchasing.PurchaseReceipts
	payments *purchasing.PurchasePayments
	returns  *purchasing.PurchaseReturns
	stock    *stocksvc.StockService
}

func newShop(t *testing.T) *shop {
	t.Helper()
	db, cfg := servicetest.New(t)
	owner := servicetest.EnsureOwner(t, db, cfg)
	var wh model.Warehouse
	require.NoError(t, db.Where("is_default").First(&wh).Error)
	return &shop{
		db: db, ctx: servicetest.OwnerCtx(context.Background(), owner), owner: owner, wh: wh.ID,
		fin: finance.NewFinanceService(db), st: statement.NewService(db),
		sales: salesvc.NewSaleService(db, cfg.Printer), products: productsvc.NewProductService(db),
		sups: suppliersvc.NewSupplierService(db), pos: purchasing.NewPurchaseOrderService(db),
		receipts: purchasing.NewPurchaseReceiptService(db), payments: purchasing.NewPurchasePaymentService(db),
		returns: purchasing.NewPurchaseReturnService(db), stock: stocksvc.NewStockService(db),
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

// applyEvents runs Keuangan's handlers over every money event in the outbox.
func (s *shop) applyEvents(t *testing.T) {
	t.Helper()
	reg := events.NewRegistry()
	s.fin.RegisterEventHandlers(reg)
	var rows []events.Outbox
	require.NoError(t, s.db.Where("topic IN ?", []string{events.TopicSaleCompleted, events.TopicSaleRefunded,
		events.TopicSalePaymentReceived, events.TopicSupplierPaymentRecorded, events.TopicSupplierRefundRecorded}).Order("id").Find(&rows).Error)
	for _, r := range rows {
		_, err := reg.Apply(context.Background(), s.db, finance.SubscriberName, r.ID)
		require.NoError(t, err)
	}
}

func (s *shop) cash(t *testing.T, name string, opening int64) string {
	t.Helper()
	resp, err := s.fin.CreateAccount(s.ctx, connect.NewRequest(&pb.CreateAccountRequest{
		Type: pb.AccountType_ACCOUNT_TYPE_CASH, Name: name, OpeningBalance: opening}))
	require.NoError(t, err)
	return resp.Msg.Account.Id
}

// takings makes acc the warehouse's cash takings account.
func (s *shop) takings(t *testing.T, acc string) {
	t.Helper()
	_, err := s.fin.SetWarehouseAccounts(s.ctx, connect.NewRequest(&pb.SetWarehouseAccountsRequest{
		WarehouseId: s.wh, CashAccountId: acc, NonCashAccountId: acc}))
	require.NoError(t, err)
}

func (s *shop) category(t *testing.T, kind, name string) string {
	t.Helper()
	var c model.FinanceCategory
	require.NoError(t, s.db.Where("kind = ? AND name = ?", kind, name).First(&c).Error)
	return c.ID
}

func (s *shop) product(t *testing.T, sku string, price int64) string {
	t.Helper()
	resp, err := s.products.CreateProduct(s.ctx, connect.NewRequest(&inventoryifacev1.CreateProductRequest{
		Sku: sku, Name: "Produk " + sku, Unit: "tablet", UnitPrice: price}))
	require.NoError(t, err)
	return resp.Msg.Product.Id
}

func (s *shop) supplier(t *testing.T, code string) string {
	t.Helper()
	resp, err := s.sups.CreateSupplier(s.ctx, connect.NewRequest(&inventoryifacev1.CreateSupplierRequest{Code: code, Name: "PBF " + code}))
	require.NoError(t, err)
	return resp.Msg.Supplier.Id
}

// restock orders qty at unitCost, sends and receives it all; returns the PO id
// and the receipt line id.
func (s *shop) restock(t *testing.T, supplierID, productID string, qty int32, unitCost int64) (poID, receiptItemID string) {
	t.Helper()
	po, err := s.pos.CreatePurchaseOrder(s.ctx, connect.NewRequest(&purchasingifacev1.CreatePurchaseOrderRequest{
		SupplierId: supplierID,
		Items:      []*purchasingifacev1.PurchaseOrderItemInput{{ProductId: productID, OrderedQty: qty, UnitCostPrice: unitCost}},
	}))
	require.NoError(t, err)
	poID = po.Msg.Order.Id
	_, err = s.pos.SendPurchaseOrder(s.ctx, connect.NewRequest(&purchasingifacev1.SendPurchaseOrderRequest{Id: poID}))
	require.NoError(t, err)
	rc, err := s.receipts.CreateReceipt(s.ctx, connect.NewRequest(&purchasingifacev1.CreateReceiptRequest{
		PurchaseOrderId: poID,
		Lines: []*purchasingifacev1.ReceiveLineInput{{PurchaseOrderItemId: po.Msg.Order.Items[0].Id, Qty: qty,
			ExpiryDate: "2099-12-31", BatchNumber: "LOT-" + poID[:6]}},
	}))
	require.NoError(t, err)
	return poID, rc.Msg.Receipt.Items[0].Id
}

func (s *shop) pay(t *testing.T, poID, accountID string, amount int64) {
	t.Helper()
	_, err := s.payments.PayPurchase(s.ctx, connect.NewRequest(&purchasingifacev1.PayPurchaseRequest{
		PurchaseOrderId: poID, Amount: amount, AccountId: accountID}))
	require.NoError(t, err)
}

func (s *shop) draft(t *testing.T, productID string, qty int32, customerID string) string {
	t.Helper()
	resp, err := s.sales.StartSale(s.ctx, connect.NewRequest(&posifacev1.StartSaleRequest{}))
	require.NoError(t, err)
	id := resp.Msg.Sale.Id
	_, err = s.sales.AddItem(s.ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: id, ProductId: productID, Qty: qty}))
	require.NoError(t, err)
	if customerID != "" {
		_, err = s.sales.SetSaleCustomer(s.ctx, connect.NewRequest(&posifacev1.SetSaleCustomerRequest{SaleId: id, CustomerId: customerID}))
		require.NoError(t, err)
	}
	return id
}

func (s *shop) cashSale(t *testing.T, productID string, qty int32, total int64) string {
	t.Helper()
	id := s.draft(t, productID, qty, "")
	_, err := s.sales.CompleteSale(s.ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{
		SaleId: id, PaymentSource: posifacev1.PaymentSource_PAYMENT_SOURCE_CASH, PaidAmount: total}))
	require.NoError(t, err)
	return id
}

func (s *shop) creditSale(t *testing.T, productID string, qty int32, customerID string, down int64) string {
	t.Helper()
	id := s.draft(t, productID, qty, customerID)
	req := &posifacev1.CompleteSaleRequest{SaleId: id, IsCredit: true,
		DueDate: time.Now().AddDate(0, 0, 14).Format("2006-01-02"), DownPayment: down}
	if down > 0 {
		req.PaymentSource, req.PaidAmount = posifacev1.PaymentSource_PAYMENT_SOURCE_CASH, down
	}
	_, err := s.sales.CompleteSale(s.ctx, connect.NewRequest(req))
	require.NoError(t, err)
	return id
}

func (s *shop) customer(t *testing.T, name string) string {
	t.Helper()
	c := model.Customer{Name: name}
	require.NoError(t, s.db.Create(&c).Error)
	return c.ID
}

// statements reads one column [from, to).
func (s *shop) statements(t *testing.T, from, to time.Time) *pb.GetFinancialStatementsResponse {
	t.Helper()
	resp, err := s.st.GetFinancialStatements(s.ctx, connect.NewRequest(&pb.GetFinancialStatementsRequest{
		FromUnix: from.Unix(), ToUnix: to.Unix()}))
	require.NoError(t, err)
	return resp.Msg
}

// requireBalanced checks the balance identity and the internal sums of both
// positions of a column, and that the equity statement agrees with them.
func requireBalanced(t *testing.T, r *pb.GetFinancialStatementsResponse) {
	t.Helper()
	for _, bs := range []*pb.BalanceSheet{r.Balance, r.OpeningBalance} {
		require.True(t, bs.Balanced, "assets %d vs liabilities+equity %d", bs.TotalAssets, bs.TotalLiabilitiesEquity)
		require.Equal(t, bs.TotalAssets, bs.TotalLiabilitiesEquity)
		require.Equal(t, bs.TotalCurrentAssets+bs.TotalFixedAssets, bs.TotalAssets)
		require.Equal(t, bs.Payables+bs.TaxPayable, bs.TotalLiabilities)
		require.Equal(t, bs.Capital-bs.Drawings+bs.RetainedEarnings+bs.CurrentProfit, bs.TotalEquity)
	}
	require.Equal(t, r.Balance.TotalEquity, r.Equity.ClosingEquity)
	require.Equal(t, r.OpeningBalance.TotalEquity, r.Equity.OpeningEquity)
	require.Equal(t, r.Income.NetProfit, r.Balance.CurrentProfit)
	var accounts int64
	for _, a := range r.Balance.Cash {
		accounts += a.Balance
	}
	require.Equal(t, accounts, r.CashFlow.ClosingCash, "cash flow closes on the accounts' balances")
}

// today's local midnight and helpers for whole-day ranges.
func midnight(t time.Time) time.Time {
	t = t.In(time.Local)
	return time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.Local)
}

func dateIn(n int) string { return midnight(time.Now()).AddDate(0, 0, n).Format("2006-01-02") }
