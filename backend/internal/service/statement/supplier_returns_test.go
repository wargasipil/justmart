package statement_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/model"
)

func (s *shop) supplierReturn(t *testing.T, batchID string, qty int32) *purchasingifacev1.PurchaseReturn {
	t.Helper()
	r, err := s.returns.CreateSupplierReturn(s.ctx, connect.NewRequest(&purchasingifacev1.CreateSupplierReturnRequest{
		Lines: []*purchasingifacev1.SupplierReturnLineInput{{BatchId: batchID, Qty: qty, Reason: purchasingifacev1.ReturnReason_RETURN_REASON_DAMAGED}}}))
	require.NoError(t, err)
	sent, err := s.returns.SendSupplierReturn(s.ctx, connect.NewRequest(&purchasingifacev1.SendSupplierReturnRequest{Id: r.Msg.PurchaseReturn.Id}))
	require.NoError(t, err)
	return sent.Msg.PurchaseReturn
}

func (s *shop) settleReturn(t *testing.T, req *purchasingifacev1.SettleSupplierReturnRequest) {
	t.Helper()
	_, err := s.returns.SettleSupplierReturn(s.ctx, connect.NewRequest(req))
	require.NoError(t, err)
}

// acceptance: RET-21
// Supplier returns keep the statements balanced at every step: a hold moves
// nothing; a sent return turns stock into what the supplier owes; settling
// brings money, credit, replacement goods or a lower bill back, and the gap
// is Kerugian retur in Laba rugi.
func TestStatements_SupplierReturnsBalance(t *testing.T) {
	t.Parallel()
	s := newShop(t)
	acc := s.cash(t, "Kas", 100000)
	sup := s.supplier(t, "RT")
	prod := s.product(t, "RT-1", 1000)
	poID, riID := s.restock(t, sup, prod, 10, 500)
	var ri model.PurchaseReceiptItem
	require.NoError(t, s.db.Where("id = ?", riID).First(&ri).Error)
	lot := *ri.BatchID
	s.pay(t, poID, acc, 5000)
	s.applyEvents(t)

	from, to := midnight(time.Now()), midnight(time.Now()).AddDate(0, 0, 1)
	base := s.statements(t, from, to)
	requireBalanced(t, base)
	require.Equal(t, int64(5000), base.Balance.Inventory)

	// A hold changes nothing in the books.
	hold, err := s.returns.CreateSupplierReturn(s.ctx, connect.NewRequest(&purchasingifacev1.CreateSupplierReturnRequest{
		Lines: []*purchasingifacev1.SupplierReturnLineInput{{BatchId: lot, Qty: 1, Reason: purchasingifacev1.ReturnReason_RETURN_REASON_OTHER}}}))
	require.NoError(t, err)
	r := s.statements(t, from, to)
	requireBalanced(t, r)
	require.Equal(t, int64(5000), r.Balance.Inventory)
	_, err = s.returns.CancelSupplierReturn(s.ctx, connect.NewRequest(&purchasingifacev1.CancelSupplierReturnRequest{Id: hold.Msg.PurchaseReturn.Id, Reason: "salah input"}))
	require.NoError(t, err)

	// Sent: stock becomes what the supplier owes.
	a := s.supplierReturn(t, lot, 4) // 2000
	r = s.statements(t, from, to)
	requireBalanced(t, r)
	require.Equal(t, int64(3000), r.Balance.Inventory)
	require.Equal(t, int64(2000), r.Balance.ReturnsInTransit)
	require.Equal(t, int64(2000), r.Balance.SupplierReceivables)
	require.Equal(t, int64(5000), r.Balance.TotalCurrentAssets-r.Balance.TotalCash) // stock + owed: still 5000

	// A: Uang kembali 1500 (loss 500).
	s.settleReturn(t, &purchasingifacev1.SettleSupplierReturnRequest{Id: a.Id,
		MoneyForm: purchasingifacev1.ReturnMoneyForm_RETURN_MONEY_FORM_REFUND, AccountId: acc,
		Lines: []*purchasingifacev1.SettleLineInput{{ItemId: a.Items[0].Id, Kind: purchasingifacev1.ReturnSettleKind_RETURN_SETTLE_KIND_MONEY, ValueAmount: 1500}}})
	// B: 3 units (1500) to supplier credit.
	b := s.supplierReturn(t, lot, 3)
	s.settleReturn(t, &purchasingifacev1.SettleSupplierReturnRequest{Id: b.Id,
		MoneyForm: purchasingifacev1.ReturnMoneyForm_RETURN_MONEY_FORM_CREDIT,
		Lines:     []*purchasingifacev1.SettleLineInput{{ItemId: b.Items[0].Id, Kind: purchasingifacev1.ReturnSettleKind_RETURN_SETTLE_KIND_MONEY, ValueAmount: 1500}}})
	// C: 1 unit (500) replaced by another product worth 300 (loss 200).
	other, err := s.products.CreateProduct(s.ctx, connect.NewRequest(&inventoryifacev1.CreateProductRequest{
		Sku: "RT-2", Name: "Pengganti", Unit: "tablet", UnitPrice: 800}))
	require.NoError(t, err)
	c := s.supplierReturn(t, lot, 1)
	s.settleReturn(t, &purchasingifacev1.SettleSupplierReturnRequest{Id: c.Id, Lines: []*purchasingifacev1.SettleLineInput{{
		ItemId: c.Items[0].Id, Kind: purchasingifacev1.ReturnSettleKind_RETURN_SETTLE_KIND_REPLACE,
		ReplacementProductId: other.Msg.Product.Id, Qty: 3, BatchNumber: "PG-1", ExpiryDate: "2099-12-31", ValueAmount: 300}}})
	// The credit pays part of a new order, and some is cashed out.
	bill, _ := s.restock(t, sup, prod, 4, 500) // owes 2000
	_, err = s.payments.PayPurchase(s.ctx, connect.NewRequest(&purchasingifacev1.PayPurchaseRequest{
		PurchaseOrderId: bill, Amount: 2000, CreditAmount: 1000, AccountId: acc}))
	require.NoError(t, err)
	_, err = s.returns.CashOutSupplierCredit(s.ctx, connect.NewRequest(&purchasingifacev1.CashOutSupplierCreditRequest{
		SupplierId: sup, AccountId: acc, Amount: 200}))
	require.NoError(t, err)

	// Before Keuangan applied the money: it sits outside the accounts, balanced.
	r = s.statements(t, from, to)
	requireBalanced(t, r)
	s.applyEvents(t)
	r = s.statements(t, from, to)
	requireBalanced(t, r)
	require.Zero(t, r.Balance.ReturnsInTransit)
	require.Equal(t, int64(300), r.Balance.SupplierCredit) // 1500 - 1000 - 200
	require.Equal(t, int64(300), r.Balance.SupplierReceivables)
	require.Equal(t, int64(700), r.Income.ReturnLosses) // 500 + 200
	require.Equal(t, int64(1700), r.CashFlow.RefundsFromSuppliers)
	require.Zero(t, r.Balance.CashOutside)
	require.Zero(t, r.Balance.Payables) // both orders paid (one partly by credit)
	// Stock: 10 - 4 - 3 - 1 = 2 of the lot (1000) + the new order 2000 + replacement 300.
	require.Equal(t, int64(3300), r.Balance.Inventory)
	require.Len(t, r.Notes.SupplierReceivablesBySupplier, 1)
}
