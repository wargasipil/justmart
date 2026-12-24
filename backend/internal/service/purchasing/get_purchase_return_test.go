package purchasing_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/purchasing_iface/v1"
)

// GetPurchaseReturn reads one return with its names, lots and rounds.
func TestGetPurchaseReturn_LinesAndRounds(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	_, _, _, _, lot := e.poLot(t, "GR", 10, 500)
	r := e.send(t, e.prepare(t, line(lot, 2)).Id)
	_, err := e.settle(&pb.SettleSupplierReturnRequest{Id: r.Id, MoneyForm: pb.ReturnMoneyForm_RETURN_MONEY_FORM_CREDIT,
		Note: "nota 12", Lines: []*pb.SettleLineInput{money(r.Items[0].Id, 1000)}})
	require.NoError(t, err)

	resp, err := e.returns.GetPurchaseReturn(e.ctx, connect.NewRequest(&pb.GetPurchaseReturnRequest{Id: r.Id}))
	require.NoError(t, err)
	got := resp.Msg.PurchaseReturn
	require.Equal(t, "PBF GR", got.SupplierName)
	require.NotEmpty(t, got.WarehouseName)
	require.Equal(t, "Produk GR", got.Items[0].ProductName)
	require.Equal(t, "LOT-GR", got.Items[0].BatchNumber)
	require.Len(t, got.Settlements, 1)
	require.Equal(t, "nota 12", got.Settlements[0].Note)

	_, err = e.returns.GetPurchaseReturn(e.ctx, connect.NewRequest(&pb.GetPurchaseReturnRequest{Id: "00000000-0000-4000-8000-0000000000ff"}))
	requireRetToken(t, err, connect.CodeNotFound, "purchasing.return_not_found")
}
