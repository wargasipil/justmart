package finance_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

// GetFixedAsset reads one asset; an unknown id is not found.
func TestGetFixedAsset_ReadsOneAsset(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.asset(t, &pb.CreateFixedAssetRequest{Name: "Rak", PurchaseDate: dayStr(0), Cost: 600_000, UsefulLifeMonths: 6})
	got, err := e.svc.GetFixedAsset(e.ctx, connect.NewRequest(&pb.GetFixedAssetRequest{Id: a.Id}))
	require.NoError(t, err)
	require.Equal(t, "Rak", got.Msg.Asset.Name)
	require.Equal(t, int64(100_000), got.Msg.Asset.MonthlyDepreciation)
	require.Equal(t, int64(600_000), got.Msg.Asset.BookValue)
	_, err = e.svc.GetFixedAsset(e.ctx, connect.NewRequest(&pb.GetFixedAssetRequest{Id: "missing"}))
	requireToken(t, err, connect.CodeNotFound, "finance.asset_not_found")
}
