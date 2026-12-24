package purchasing_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// acceptance: RET-18
func TestPayPurchase_WithSupplierCreditAndAnAccount(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup, prod := e.creditOf(t, "PC") // credit 2000
	acc, fin := e.account(t, "Kas")
	bill := e.createPO(t, sup, prod, 10, 500) // owes 5000
	e.sendPO(t, bill.Id)

	// More credit than the supplier holds is refused; so is credit above the payment.
	_, err := e.payments.PayPurchase(e.ctx, connect.NewRequest(&pb.PayPurchaseRequest{
		PurchaseOrderId: bill.Id, Amount: 5000, CreditAmount: 2500, AccountId: acc}))
	requireRetToken(t, err, connect.CodeFailedPrecondition, "purchasing.credit_short")
	_, err = e.payments.PayPurchase(e.ctx, connect.NewRequest(&pb.PayPurchaseRequest{
		PurchaseOrderId: bill.Id, Amount: 1000, CreditAmount: 1500, AccountId: acc}))
	requireRetToken(t, err, connect.CodeInvalidArgument, "purchasing.credit_amount_invalid")

	resp, err := e.payments.PayPurchase(e.ctx, connect.NewRequest(&pb.PayPurchaseRequest{
		PurchaseOrderId: bill.Id, Amount: 5000, CreditAmount: 2000, AccountId: acc}))
	require.NoError(t, err)
	require.Zero(t, resp.Msg.Outstanding)
	require.Zero(t, resp.Msg.CreditBalance)
	require.Zero(t, e.credit(t, sup).Balance)

	// Keuangan takes only the account's part out.
	e.applyMoney(t, fin)
	require.Equal(t, int64(-3000), e.balance(t, acc))
	var p model.SupplierPayment
	require.NoError(t, e.db.Where("purchase_order_id = ?", bill.Id).First(&p).Error)
	require.Equal(t, int64(5000), p.Amount)
	require.Equal(t, int64(2000), p.CreditAmount)

	hist, err := e.returns.ListSupplierCreditEntries(e.ctx, connect.NewRequest(&pb.ListSupplierCreditEntriesRequest{SupplierId: sup}))
	require.NoError(t, err)
	require.Equal(t, pb.SupplierCreditKind_SUPPLIER_CREDIT_KIND_PAYMENT, hist.Msg.Entries[0].Kind) // newest first
	require.Equal(t, bill.Id, hist.Msg.Entries[0].PurchaseOrderId)
	require.Equal(t, int64(0), hist.Msg.Entries[0].BalanceAfter)
}

// A payment fully covered by credit needs no account (RET-18).
func TestPayPurchase_AllFromCreditNeedsNoAccount(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup, prod := e.creditOf(t, "PA")
	e.account(t, "Kas") // the shop keeps accounts
	bill := e.createPO(t, sup, prod, 2, 500)
	e.sendPO(t, bill.Id)
	resp, err := e.payments.PayPurchase(e.ctx, connect.NewRequest(&pb.PayPurchaseRequest{
		PurchaseOrderId: bill.Id, Amount: 1000, CreditAmount: 1000}))
	require.NoError(t, err)
	require.Equal(t, int64(1000), resp.Msg.CreditBalance)
}
