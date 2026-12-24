package purchasing_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/purchasing_iface/v1"
)

// The credit history pages newest first with each entry's balance after it.
func TestListSupplierCreditEntries_NewestFirstPaged(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup, _ := e.creditOf(t, "LE") // +2000
	acc, _ := e.account(t, "Kas")
	_, err := e.returns.CashOutSupplierCredit(e.ctx, connect.NewRequest(&pb.CashOutSupplierCreditRequest{
		SupplierId: sup, AccountId: acc, Amount: 500}))
	require.NoError(t, err)

	resp, err := e.returns.ListSupplierCreditEntries(e.ctx, connect.NewRequest(&pb.ListSupplierCreditEntriesRequest{SupplierId: sup, Limit: 1}))
	require.NoError(t, err)
	require.Equal(t, int32(2), resp.Msg.Total)
	require.Len(t, resp.Msg.Entries, 1)
	require.Equal(t, pb.SupplierCreditKind_SUPPLIER_CREDIT_KIND_CASHOUT, resp.Msg.Entries[0].Kind)
	require.Equal(t, int64(1500), resp.Msg.Entries[0].BalanceAfter)

	_, err = e.returns.ListSupplierCreditEntries(e.ctx, connect.NewRequest(&pb.ListSupplierCreditEntriesRequest{}))
	requireRetToken(t, err, connect.CodeInvalidArgument, "purchasing.supplier_required")
}
