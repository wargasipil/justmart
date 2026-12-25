package purchasing_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
)

func TestListSupplierPayments_NewestFirst(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	supID := e.seedSupplier(t, "SUP-L1", "List supplier")
	prodID := e.seedProduct(t, "lsp-sku", "LSP", 1000)
	po := e.createPO(t, supID, prodID, 10, 1000)
	e.sendPO(t, po.Id) // a draft cannot be paid (card BF2)
	for i, days := range []int{3, 1, 2} {
		_, err := e.payments.PayPurchase(e.ctx, connect.NewRequest(&purchasingifacev1.PayPurchaseRequest{
			PurchaseOrderId: po.Id, Amount: int64(1000 * (i + 1)), PaidOn: time.Now().AddDate(0, 0, -days).Unix(),
		}))
		require.NoError(t, err)
	}
	resp, err := e.payments.ListSupplierPayments(e.ctx, connect.NewRequest(&purchasingifacev1.ListSupplierPaymentsRequest{PurchaseOrderId: po.Id}))
	require.NoError(t, err)
	require.Equal(t, int32(3), resp.Msg.Total)
	require.Equal(t, []int64{2000, 3000, 1000}, []int64{
		resp.Msg.Payments[0].Amount, resp.Msg.Payments[1].Amount, resp.Msg.Payments[2].Amount}, "by paid date, newest first")

	page, err := e.payments.ListSupplierPayments(e.ctx, connect.NewRequest(&purchasingifacev1.ListSupplierPaymentsRequest{
		PurchaseOrderId: po.Id, Limit: 1, Offset: 1}))
	require.NoError(t, err)
	require.Equal(t, int32(3), page.Msg.Total)
	require.Len(t, page.Msg.Payments, 1)

	_, err = e.payments.ListSupplierPayments(e.ctx, connect.NewRequest(&purchasingifacev1.ListSupplierPaymentsRequest{}))
	require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err))
}
