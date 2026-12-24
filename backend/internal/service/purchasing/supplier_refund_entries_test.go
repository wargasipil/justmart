package purchasing_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	pb "github.com/justmart/backend/gen/purchasing_iface/v1"
)

// acceptance: FIN-60
// Kas & bank names the money a supplier paid back (card RF1): Uang kembali
// on a return carries the return (id + RTN number) and the supplier, Cairkan
// saldo the supplier only, so the statement can say what it was and link it.
func TestListAccountEntries_SupplierRefundNamesItsReturn(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup, _, _, _, lot := e.poLot(t, "RF", 10, 500)
	acc, fin := e.account(t, "Kas")

	r := e.send(t, e.prepare(t, line(lot, 2)).Id)
	_, err := e.settle(&pb.SettleSupplierReturnRequest{Id: r.Id, MoneyForm: pb.ReturnMoneyForm_RETURN_MONEY_FORM_REFUND,
		AccountId: acc, Lines: []*pb.SettleLineInput{money(r.Items[0].Id, 900)}})
	require.NoError(t, err)
	c := e.send(t, e.prepare(t, line(lot, 3)).Id)
	_, err = e.settle(&pb.SettleSupplierReturnRequest{Id: c.Id, MoneyForm: pb.ReturnMoneyForm_RETURN_MONEY_FORM_CREDIT,
		Lines: []*pb.SettleLineInput{money(c.Items[0].Id, 1500)}})
	require.NoError(t, err)
	_, err = e.returns.CashOutSupplierCredit(e.ctx, connect.NewRequest(&pb.CashOutSupplierCreditRequest{
		SupplierId: sup, AccountId: acc, Amount: 400}))
	require.NoError(t, err)
	e.applyMoney(t, fin)

	resp, err := fin.ListAccountEntries(e.ctx, connect.NewRequest(&financeifacev1.ListAccountEntriesRequest{
		AccountId: acc, Kinds: []financeifacev1.EntryKind{financeifacev1.EntryKind_ENTRY_KIND_SUPPLIER_REFUND}}))
	require.NoError(t, err)
	require.Len(t, resp.Msg.Entries, 2)
	byAmount := map[int64]*financeifacev1.AccountEntry{}
	for _, en := range resp.Msg.Entries {
		require.Equal(t, sup, en.SupplierId)
		require.Equal(t, "PBF RF", en.SupplierName)
		require.NotEmpty(t, en.SupplierRefundId)
		byAmount[en.Amount] = en
	}
	refund := byAmount[900]
	require.NotNil(t, refund)
	require.Equal(t, r.Id, refund.PurchaseReturnId)
	require.Equal(t, r.ReturnNo, refund.ReturnNo)
	cashOut := byAmount[400]
	require.NotNil(t, cashOut)
	require.Empty(t, cashOut.PurchaseReturnId, "Cairkan saldo settles no return")
	require.Empty(t, cashOut.ReturnNo)
}
