package finance_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

// Disposing of an asset records the date and the money received; money needs
// an account and posts a FIXED_ASSET entry (+); an asset is disposed of once,
// never before it was bought.
// acceptance: RPT-12
func TestDisposeFixedAsset_RecordsTheMoneyOnce(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas", 0)
	a := e.asset(t, &pb.CreateFixedAssetRequest{Name: "Kulkas", PurchaseDate: dayStr(40), Cost: 1_200_000, UsefulLifeMonths: 12})

	_, err := e.svc.DisposeFixedAsset(e.ctx, connect.NewRequest(&pb.DisposeFixedAssetRequest{Id: a.Id,
		DisposedDate: dayStr(1), DisposalAmount: 500_000}))
	requireToken(t, err, connect.CodeInvalidArgument, "finance.account_required")
	_, err = e.svc.DisposeFixedAsset(e.ctx, connect.NewRequest(&pb.DisposeFixedAssetRequest{Id: a.Id,
		DisposedDate: dayStr(41)}))
	requireToken(t, err, connect.CodeInvalidArgument, "finance.asset_date_invalid")

	resp, err := e.svc.DisposeFixedAsset(e.ctx, connect.NewRequest(&pb.DisposeFixedAssetRequest{Id: a.Id,
		DisposedDate: dayStr(1), DisposalAmount: 500_000, AccountId: kas.Id, Note: "dijual"}))
	require.NoError(t, err)
	got := resp.Msg.Asset
	require.Equal(t, dayStr(1), got.DisposedDate)
	require.Equal(t, int64(500_000), got.DisposalAmount)
	require.Zero(t, got.BookValue)
	require.Equal(t, int64(500_000), e.get(t, kas.Id).Balance)
	require.Equal(t, pb.EntryKind_ENTRY_KIND_FIXED_ASSET, e.entries(t, kas.Id)[0].Kind)

	_, err = e.svc.DisposeFixedAsset(e.ctx, connect.NewRequest(&pb.DisposeFixedAssetRequest{Id: a.Id, DisposedDate: dayStr(0)}))
	requireToken(t, err, connect.CodeFailedPrecondition, "finance.asset_disposed")
	_, err = e.svc.DisposeFixedAsset(e.ctx, connect.NewRequest(&pb.DisposeFixedAssetRequest{Id: "nope", DisposedDate: dayStr(0)}))
	requireToken(t, err, connect.CodeNotFound, "finance.asset_not_found")
}
