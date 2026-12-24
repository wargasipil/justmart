package purchasing_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// creditOf settles a return of 4 x 500 as supplier credit and returns the
// supplier (credit 2000) and the product.
func (e *poEnv) creditOf(t *testing.T, tag string) (sup, prod string) {
	t.Helper()
	sup, prod, _, _, lot := e.poLot(t, tag, 10, 500)
	r := e.send(t, e.prepare(t, line(lot, 4)).Id)
	_, err := e.settle(&pb.SettleSupplierReturnRequest{Id: r.Id, MoneyForm: pb.ReturnMoneyForm_RETURN_MONEY_FORM_CREDIT,
		Lines: []*pb.SettleLineInput{money(r.Items[0].Id, 2000)}})
	require.NoError(t, err)
	return sup, prod
}

// acceptance: RET-19
func TestCashOutSupplierCredit_MoneyInCreditDown(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup, _ := e.creditOf(t, "CO")
	acc, fin := e.account(t, "Bank")

	_, err := e.returns.CashOutSupplierCredit(e.ctx, connect.NewRequest(&pb.CashOutSupplierCreditRequest{
		SupplierId: sup, AccountId: acc, Amount: 2500}))
	requireRetToken(t, err, connect.CodeFailedPrecondition, "purchasing.credit_short")
	_, err = e.returns.CashOutSupplierCredit(e.ctx, connect.NewRequest(&pb.CashOutSupplierCreditRequest{
		SupplierId: sup, Amount: 100}))
	requireRetToken(t, err, connect.CodeInvalidArgument, "purchasing.account_required")

	resp, err := e.returns.CashOutSupplierCredit(e.ctx, connect.NewRequest(&pb.CashOutSupplierCreditRequest{
		SupplierId: sup, AccountId: acc, Amount: 1200, Note: "tunai dari sales"}))
	require.NoError(t, err)
	require.Equal(t, int64(800), resp.Msg.Balance)
	require.Equal(t, pb.SupplierCreditKind_SUPPLIER_CREDIT_KIND_CASHOUT, resp.Msg.Entry.Kind)
	require.Equal(t, int64(-1200), resp.Msg.Entry.Amount)
	require.Equal(t, acc, resp.Msg.Entry.AccountId)
	require.Equal(t, int64(800), e.credit(t, sup).Balance)

	e.applyMoney(t, fin)
	require.Equal(t, int64(1200), e.balance(t, acc))
	var refund model.SupplierRefund
	require.NoError(t, e.db.Where("supplier_id = ?", sup).First(&refund).Error)
	require.Equal(t, "CREDIT", refund.Source)
}
