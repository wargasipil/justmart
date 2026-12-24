package purchasing_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/purchasing_iface/v1"
)

// acceptance: RET-2
func TestCreatePurchaseReturn_OldScreensReturnIsDoneAsPotongTagihan(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup, _, poID, riID, lot := e.poLot(t, "LG", 10, 500)

	ret, err := e.doReturn(poID, riID, 4, "rusak")
	require.NoError(t, err)
	require.Equal(t, pb.SupplierReturnStatus_SUPPLIER_RETURN_STATUS_DONE, ret.Status)
	require.True(t, ret.IsLegacy)
	require.Equal(t, sup, ret.SupplierId)
	require.Equal(t, int64(2000), ret.BillAmount)
	require.Zero(t, ret.OpenAmount)
	require.Len(t, ret.Settlements, 1)
	require.Equal(t, pb.ReturnMoneyForm_RETURN_MONEY_FORM_BILL, ret.Settlements[0].MoneyForm)
	require.Equal(t, poID, ret.Settlements[0].PurchaseOrderId)
	require.Equal(t, int64(6), e.batchOnHand(t, lot))
	require.Equal(t, int64(2000), e.getPO(t, poID).ReturnedAmount)

	// It cannot take goods a prepared return holds.
	e.prepare(t, line(lot, 5))
	_, err = e.doReturn(poID, riID, 2, "rusak")
	requireRetToken(t, err, connect.CodeFailedPrecondition, "purchasing.return_exceeds_on_hand")
}
