package finance_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

func dayStr(n int) string { return time.Unix(daysAgo(n), 0).Format("2006-01-02") }

func (e *env) asset(t *testing.T, req *pb.CreateFixedAssetRequest) *pb.FixedAsset {
	t.Helper()
	resp, err := e.svc.CreateFixedAsset(e.ctx, connect.NewRequest(req))
	require.NoError(t, err)
	return resp.Msg.Asset
}

// Buying a fixed asset from an account posts a FIXED_ASSET entry of -cost on
// the purchase date; without an account nothing moves (the owner paid). Bad
// terms, a future date and a closed period are refused.
// acceptance: RPT-11
func TestCreateFixedAsset_PaidFromAnAccountPostsAnEntry(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas", 10_000_000)
	a := e.asset(t, &pb.CreateFixedAssetRequest{Name: " Etalase kaca ", Category: "Peralatan",
		PurchaseDate: dayStr(3), Cost: 2_400_000, UsefulLifeMonths: 24, AccountId: kas.Id})
	require.Equal(t, "Etalase kaca", a.Name)
	require.Equal(t, int64(100_000), a.MonthlyDepreciation)
	require.NotEmpty(t, a.EntryId)
	es := e.entries(t, kas.Id)
	require.Equal(t, pb.EntryKind_ENTRY_KIND_FIXED_ASSET, es[0].Kind)
	require.Equal(t, int64(-2_400_000), es[0].Amount)
	require.Equal(t, a.Id, es[0].FixedAssetId)
	require.Equal(t, daysAgo(3), es[0].OccurredAt)
	require.Equal(t, int64(7_600_000), e.get(t, kas.Id).Balance)
	e.requireBalanced(t, kas.Id)

	owner := e.asset(t, &pb.CreateFixedAssetRequest{Name: "Motor", PurchaseDate: dayStr(0), Cost: 1_000_000, UsefulLifeMonths: 12})
	require.Empty(t, owner.AccountId)
	require.Empty(t, owner.EntryId)

	bad := []struct {
		req   *pb.CreateFixedAssetRequest
		code  connect.Code
		token string
	}{
		{&pb.CreateFixedAssetRequest{PurchaseDate: dayStr(0), Cost: 1, UsefulLifeMonths: 1}, connect.CodeInvalidArgument, "finance.asset_name_required"},
		{&pb.CreateFixedAssetRequest{Name: "x", PurchaseDate: dayStr(0), Cost: 0, UsefulLifeMonths: 1}, connect.CodeInvalidArgument, "finance.amount_invalid"},
		{&pb.CreateFixedAssetRequest{Name: "x", PurchaseDate: dayStr(0), Cost: 10, UsefulLifeMonths: 0}, connect.CodeInvalidArgument, "finance.asset_life_invalid"},
		{&pb.CreateFixedAssetRequest{Name: "x", PurchaseDate: dayStr(0), Cost: 10, UsefulLifeMonths: 1, ResidualValue: 10}, connect.CodeInvalidArgument, "finance.asset_residual_invalid"},
		{&pb.CreateFixedAssetRequest{Name: "x", PurchaseDate: "2026-02-30", Cost: 10, UsefulLifeMonths: 1}, connect.CodeInvalidArgument, "finance.asset_date_invalid"},
		{&pb.CreateFixedAssetRequest{Name: "x", PurchaseDate: dayStr(-2), Cost: 10, UsefulLifeMonths: 1}, connect.CodeInvalidArgument, "finance.date_in_future"},
	}
	for _, b := range bad {
		_, err := e.svc.CreateFixedAsset(e.ctx, connect.NewRequest(b.req))
		requireToken(t, err, b.code, b.token)
	}
	e.closeThrough(t, 2)
	_, err := e.svc.CreateFixedAsset(e.ctx, connect.NewRequest(&pb.CreateFixedAssetRequest{Name: "x",
		PurchaseDate: dayStr(5), Cost: 10, UsefulLifeMonths: 1, AccountId: kas.Id}))
	requireToken(t, err, connect.CodeFailedPrecondition, "finance.period_closed")
	require.Equal(t, int64(7_600_000), e.get(t, kas.Id).Balance)
}
