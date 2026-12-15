package statement_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// A day of trading: opening balance, capital in and out, a restock partly
// paid, a cash sale, an expense and a write-off. Every figure is checked
// against the records, and the balance sheet balances.
// acceptance: RPT-1
func TestStatements_ADayOfTradingBalances(t *testing.T) {
	t.Parallel()
	s := newShop(t)
	kas := s.cash(t, "Kas", 5_000_000)
	s.takings(t, kas)
	_, err := s.fin.RecordCapital(s.ctx, connect.NewRequest(&pb.RecordCapitalRequest{AccountId: kas,
		Direction: pb.CapitalDirection_CAPITAL_DIRECTION_IN, Amount: 1_000_000, Note: "setoran"}))
	require.NoError(t, err)
	_, err = s.fin.RecordCapital(s.ctx, connect.NewRequest(&pb.RecordCapitalRequest{AccountId: kas,
		Direction: pb.CapitalDirection_CAPITAL_DIRECTION_OUT, Amount: 200_000, Note: "prive"}))
	require.NoError(t, err)

	prod := s.product(t, "P1", 10_000)
	sup := s.supplier(t, "S1")
	po, _ := s.restock(t, sup, prod, 100, 6_000)
	s.pay(t, po, kas, 400_000)
	s.cashSale(t, prod, 10, 100_000)
	_, err = s.fin.RecordExpense(s.ctx, connect.NewRequest(&pb.RecordExpenseRequest{AccountId: kas,
		CategoryId: s.category(t, "EXPENSE", "Listrik & air"), Amount: 50_000}))
	require.NoError(t, err)
	var lot model.Batch
	require.NoError(t, s.db.Where("product_id = ?", prod).First(&lot).Error)
	_, err = s.stock.RecordMovement(s.ctx, connect.NewRequest(&inventoryifacev1.RecordMovementRequest{
		BatchId: lot.ID, Qty: -2, Type: inventoryifacev1.MovementType_MOVEMENT_TYPE_WRITE_OFF, Reason: "pecah"}))
	require.NoError(t, err)
	s.applyEvents(t)

	day := midnight(time.Now())
	r := s.statements(t, day, day.AddDate(0, 0, 1))
	requireBalanced(t, r)

	is := r.Income
	require.Equal(t, int64(100_000), is.GoodsSales)
	require.Equal(t, int64(100_000), is.NetRevenue)
	require.Equal(t, int64(60_000), is.Cogs)
	require.Equal(t, int64(40_000), is.GrossProfit)
	require.Len(t, is.Expenses, 1)
	require.Equal(t, "Listrik & air", is.Expenses[0].Name)
	require.Equal(t, int64(50_000), is.Expenses[0].Amount)
	require.Equal(t, int64(12_000), is.InventoryLoss)
	require.Equal(t, int64(-22_000), is.NetProfit)

	bs := r.Balance
	require.Equal(t, int64(5_450_000), bs.TotalCash)
	require.Zero(t, bs.CashOutside)
	require.Equal(t, int64(88*6_000), bs.Inventory)
	require.Equal(t, int64(200_000), bs.Payables)
	require.Equal(t, int64(6_000_000), bs.Capital)
	require.Equal(t, int64(200_000), bs.Drawings)
	require.Equal(t, int64(5_978_000), bs.TotalAssets)

	// The equity statement: capital in during the day, drawings, the loss.
	require.Equal(t, int64(6_000_000), r.Equity.CapitalIn)
	require.Equal(t, int64(200_000), r.Equity.Drawings)
	require.Equal(t, int64(5_778_000), r.Equity.ClosingEquity)

	// Arus kas over the day.
	cf := r.CashFlow
	require.Equal(t, int64(100_000), cf.ReceiptsFromCustomers)
	require.Equal(t, int64(400_000), cf.PaymentsToSuppliers)
	require.Equal(t, int64(50_000), cf.ExpensesPaid)
	require.Equal(t, int64(6_000_000), cf.CapitalIn)
	require.Equal(t, int64(5_450_000), cf.ClosingCash)
}

// Credit sales: the unpaid part is Piutang usaha per customer, a payment moves
// it to cash, a refunded credit sale leaves nothing owed, and a sale whose
// takings account was not set yet stays visible as cash outside the accounts.
// acceptance: RPT-2
func TestStatements_ReceivablesRefundsAndCashOutsideBalance(t *testing.T) {
	t.Parallel()
	s := newShop(t)
	prod := s.product(t, "P1", 10_000)
	sup := s.supplier(t, "S1")
	s.restock(t, sup, prod, 50, 4_000)
	s.cashSale(t, prod, 2, 20_000) // no takings account yet: the till keeps it
	kas := s.cash(t, "Kas", 0)
	s.takings(t, kas)

	ani := s.customer(t, "Bu Ani")
	credit := s.creditSale(t, prod, 5, ani, 10_000)
	_, err := s.sales.ReceiveSalePayment(s.ctx, connect.NewRequest(&posifacev1.ReceiveSalePaymentRequest{
		SaleId: credit, Amount: 15_000, AccountId: kas}))
	require.NoError(t, err)
	budi := s.customer(t, "Pak Budi")
	refunded := s.creditSale(t, prod, 3, budi, 0)
	_, err = s.sales.RefundSale(s.ctx, connect.NewRequest(&posifacev1.RefundSaleRequest{SaleId: refunded, Restock: true}))
	require.NoError(t, err)
	s.applyEvents(t)

	day := midnight(time.Now())
	r := s.statements(t, day, day.AddDate(0, 0, 1))
	requireBalanced(t, r)
	bs := r.Balance
	require.Equal(t, int64(25_000), bs.Receivables)
	require.Len(t, r.Notes.ReceivablesByCustomer, 1)
	require.Equal(t, "Bu Ani", r.Notes.ReceivablesByCustomer[0].Name)
	require.Equal(t, int64(20_000), bs.CashOutside)
	require.Equal(t, int64(20_000+25_000), bs.TotalCash)

	is := r.Income
	require.Equal(t, int64(20_000+50_000+30_000), is.GoodsSales)
	require.Equal(t, int64(30_000), is.SalesReturns)
	require.Equal(t, int64(70_000), is.NetRevenue)
	require.Equal(t, int64(7*4_000), is.Cogs) // the refunded goods went back to stock
}

// The notes' breakdowns add up to their statement lines.
// acceptance: RPT-13
func TestStatements_NotesAddUpToTheirLines(t *testing.T) {
	t.Parallel()
	s := newShop(t)
	kas := s.cash(t, "Kas", 1_000_000)
	s.takings(t, kas)
	p1, p2 := s.product(t, "P1", 10_000), s.product(t, "P2", 5_000)
	a, b := s.supplier(t, "A"), s.supplier(t, "B")
	poA, _ := s.restock(t, a, p1, 20, 6_000)
	poB, itemB := s.restock(t, b, p2, 10, 2_000)
	s.pay(t, poA, kas, 100_000)
	s.pay(t, poB, kas, 20_000)
	// Two of B's goods go back after B was paid in full: B owes the shop 4_000.
	_, err := s.returns.CreatePurchaseReturn(s.ctx, connect.NewRequest(&purchasingifacev1.CreatePurchaseReturnRequest{
		PurchaseOrderId: poB, Reason: "rusak",
		Lines: []*purchasingifacev1.ReturnLineInput{{PurchaseReceiptItemId: itemB, Qty: 2}}}))
	require.NoError(t, err)
	c1, c2 := s.customer(t, "C1"), s.customer(t, "C2")
	s.creditSale(t, p1, 2, c1, 0)
	s.creditSale(t, p2, 3, c2, 5_000)
	_, err = s.fin.CreateFixedAsset(s.ctx, connect.NewRequest(&pb.CreateFixedAssetRequest{Name: "Etalase",
		Category: "Peralatan", PurchaseDate: dateIn(-40), Cost: 2_400_000, UsefulLifeMonths: 24, AccountId: kas}))
	require.NoError(t, err)
	_, err = s.fin.CreateFixedAsset(s.ctx, connect.NewRequest(&pb.CreateFixedAssetRequest{Name: "Motor",
		Category: "Kendaraan", PurchaseDate: dateIn(-5), Cost: 12_000_000, UsefulLifeMonths: 48}))
	require.NoError(t, err)
	s.applyEvents(t)

	day := midnight(time.Now())
	r := s.statements(t, day, day.AddDate(0, 0, 1))
	requireBalanced(t, r)
	sum := func(ps []*pb.PartyAmount) (v int64) {
		for _, p := range ps {
			v += p.Amount
		}
		return
	}
	n := r.Notes
	require.Equal(t, r.Balance.Receivables, sum(n.ReceivablesByCustomer))
	require.Len(t, n.ReceivablesByCustomer, 2)
	require.Equal(t, r.Balance.Inventory, sum(n.InventoryByWarehouse))
	require.Equal(t, r.Balance.Payables, sum(n.PayablesBySupplier))
	require.Equal(t, int64(20_000), r.Balance.Payables)
	require.Equal(t, r.Balance.SupplierAdvances, sum(n.AdvancesBySupplier))
	require.Equal(t, int64(4_000), r.Balance.SupplierAdvances) // B was paid for goods that went back
	var cost, acc, book int64
	for _, g := range n.FixedAssets {
		cost += g.Cost
		acc += g.AccumulatedDepreciation
		book += g.BookValue
	}
	require.Equal(t, r.Balance.FixedAssetsCost, cost)
	require.Equal(t, r.Balance.AccumulatedDepreciation, acc)
	require.Equal(t, r.Balance.TotalFixedAssets, book)
	require.Equal(t, r.Balance.Capital, n.CapitalOpeningBalances+n.CapitalIn+n.CapitalGoods+n.CapitalAssets)
	require.Equal(t, int64(12_000_000), n.CapitalAssets) // the motor was paid by the owner
	var cash int64
	for _, a := range r.Balance.Cash {
		cash += a.Balance
	}
	require.Equal(t, r.Balance.TotalCash, cash+r.Balance.CashOutside)
}

// A statement of a closed period is final and still balances; hand postings
// dated inside it are refused, so it cannot move.
// acceptance: RPT-5
func TestStatements_ClosedPeriodIsFinalAndBalances(t *testing.T) {
	t.Parallel()
	s := newShop(t)
	kas := s.cash(t, "Kas", 0)
	_, err := s.fin.RecordCapital(s.ctx, connect.NewRequest(&pb.RecordCapitalRequest{AccountId: kas,
		Direction: pb.CapitalDirection_CAPITAL_DIRECTION_IN, Amount: 3_000_000, OccurredOn: midnight(time.Now()).AddDate(0, 0, -20).Unix()}))
	require.NoError(t, err)
	_, err = s.fin.CreateFixedAsset(s.ctx, connect.NewRequest(&pb.CreateFixedAssetRequest{Name: "Kulkas",
		PurchaseDate: dateIn(-15), Cost: 1_200_000, UsefulLifeMonths: 12, AccountId: kas}))
	require.NoError(t, err)
	_, err = s.fin.RecordExpense(s.ctx, connect.NewRequest(&pb.RecordExpenseRequest{AccountId: kas,
		CategoryId: s.category(t, "EXPENSE", "Sewa"), Amount: 500_000, OccurredOn: midnight(time.Now()).AddDate(0, 0, -12).Unix()}))
	require.NoError(t, err)
	through := dateIn(-10)
	_, err = s.fin.CloseBooks(s.ctx, connect.NewRequest(&pb.CloseBooksRequest{ClosedThrough: through}))
	require.NoError(t, err)

	from := midnight(time.Now()).AddDate(0, 0, -20)
	r := s.statements(t, from, midnight(time.Now()).AddDate(0, 0, -9))
	requireBalanced(t, r)
	require.True(t, r.Final)
	require.Equal(t, through, r.ClosedThrough)
	require.Equal(t, int64(500_000), r.Income.Expenses[0].Amount)

	open := s.statements(t, from, midnight(time.Now()).AddDate(0, 0, 1))
	requireBalanced(t, open)
	require.False(t, open.Final)

	_, err = s.fin.CreateFixedAsset(s.ctx, connect.NewRequest(&pb.CreateFixedAssetRequest{Name: "Late",
		PurchaseDate: dateIn(-11), Cost: 100_000, UsefulLifeMonths: 12}))
	requireToken(t, err, connect.CodeFailedPrecondition, "finance.period_closed")
}

// Asked for a bad range, the service refuses.
func TestGetFinancialStatements_RefusesABadRange(t *testing.T) {
	t.Parallel()
	s := newShop(t)
	now := time.Now()
	_, err := s.st.GetFinancialStatements(s.ctx, connect.NewRequest(&pb.GetFinancialStatementsRequest{
		FromUnix: now.Unix(), ToUnix: now.Unix()}))
	requireToken(t, err, connect.CodeInvalidArgument, "statement.range_invalid")
	_, err = s.st.GetFinancialStatements(s.ctx, connect.NewRequest(&pb.GetFinancialStatementsRequest{
		FromUnix: now.AddDate(-2, 0, 0).Unix(), ToUnix: now.Unix()}))
	requireToken(t, err, connect.CodeInvalidArgument, "statement.range_too_long")
}
