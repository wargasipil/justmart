package finance_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/service/servicetest"
)

// The register lists assets newest purchase first, hides disposed ones unless
// asked, searches name/category and totals cost and book value over the whole
// filtered set; one asset reads back with its depreciation.
// acceptance: RPT-19
func TestListFixedAssets_PagesFiltersAndTotals(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	old := e.asset(t, &pb.CreateFixedAssetRequest{Name: "Etalase", Category: "Peralatan", PurchaseDate: dayStr(400), Cost: 1_200_000, UsefulLifeMonths: 12})
	e.asset(t, &pb.CreateFixedAssetRequest{Name: "Motor", Category: "Kendaraan", PurchaseDate: dayStr(10), Cost: 12_000_000, UsefulLifeMonths: 48})
	gone := e.asset(t, &pb.CreateFixedAssetRequest{Name: "Printer", Category: "Peralatan", PurchaseDate: dayStr(20), Cost: 900_000, UsefulLifeMonths: 12})
	_, err := e.svc.DisposeFixedAsset(e.ctx, connect.NewRequest(&pb.DisposeFixedAssetRequest{Id: gone.Id, DisposedDate: dayStr(0)}))
	require.NoError(t, err)

	resp, err := e.svc.ListFixedAssets(e.ctx, connect.NewRequest(&pb.ListFixedAssetsRequest{Limit: 1}))
	require.NoError(t, err)
	require.Equal(t, int32(2), resp.Msg.Total)
	require.Len(t, resp.Msg.Assets, 1)
	require.Equal(t, "Motor", resp.Msg.Assets[0].Name)
	require.Equal(t, int64(13_200_000), resp.Msg.TotalCost)
	// The etalase (12 months, bought >12 months ago) is fully depreciated.
	require.Equal(t, resp.Msg.TotalBookValue, int64(12_000_000)-resp.Msg.Assets[0].AccumulatedDepreciation)

	resp, err = e.svc.ListFixedAssets(e.ctx, connect.NewRequest(&pb.ListFixedAssetsRequest{IncludeDisposed: true, Query: "peral"}))
	require.NoError(t, err)
	require.Equal(t, int32(2), resp.Msg.Total)

	admin := servicetest.CtxAs(e.ctx, "PHARMACIST", e.ownerID)
	got, err := e.svc.GetFixedAsset(admin, connect.NewRequest(&pb.GetFixedAssetRequest{Id: old.Id}))
	require.NoError(t, err)
	require.Equal(t, int64(1_200_000), got.Msg.Asset.AccumulatedDepreciation)
	require.Zero(t, got.Msg.Asset.BookValue)
}
