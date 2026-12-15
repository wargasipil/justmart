package finance_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

// Editing an asset changes its name, category, note and depreciation terms;
// cost and date stay; a disposed asset keeps its terms.
// acceptance: RPT-18
func TestUpdateFixedAsset_EditsTermsNotMoney(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.asset(t, &pb.CreateFixedAssetRequest{Name: "Laptop", PurchaseDate: dayStr(0), Cost: 6_000_000, UsefulLifeMonths: 12})
	resp, err := e.svc.UpdateFixedAsset(e.ctx, connect.NewRequest(&pb.UpdateFixedAssetRequest{Id: a.Id,
		Name: "Laptop kasir", Category: "Elektronik", UsefulLifeMonths: 24, ResidualValue: 600_000, Note: "garansi"}))
	require.NoError(t, err)
	got := resp.Msg.Asset
	require.Equal(t, "Laptop kasir", got.Name)
	require.Equal(t, "Elektronik", got.Category)
	require.Equal(t, int64(6_000_000), got.Cost)
	require.Equal(t, int64(225_000), got.MonthlyDepreciation)

	_, err = e.svc.UpdateFixedAsset(e.ctx, connect.NewRequest(&pb.UpdateFixedAssetRequest{Id: a.Id,
		Name: "x", UsefulLifeMonths: 24, ResidualValue: 6_000_000}))
	requireToken(t, err, connect.CodeInvalidArgument, "finance.asset_residual_invalid")

	_, err = e.svc.DisposeFixedAsset(e.ctx, connect.NewRequest(&pb.DisposeFixedAssetRequest{Id: a.Id, DisposedDate: dayStr(0)}))
	require.NoError(t, err)
	_, err = e.svc.UpdateFixedAsset(e.ctx, connect.NewRequest(&pb.UpdateFixedAssetRequest{Id: a.Id,
		Name: "Laptop kasir", UsefulLifeMonths: 36, ResidualValue: 600_000}))
	requireToken(t, err, connect.CodeFailedPrecondition, "finance.asset_disposed")
}
