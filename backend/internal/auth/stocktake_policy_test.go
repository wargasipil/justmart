package auth_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	_ "github.com/justmart/backend/gen/stocktake_iface/v1"
	_ "github.com/justmart/backend/gen/warehouse_iface/v1"
	"github.com/justmart/backend/internal/auth"
)

// Stok opname is a managers' job end to end: every StocktakeService RPC,
// RecordCount included, admits OWNER + PHARMACIST and no till role (the menu
// and the page say the same). And "Aktifkan lagi" on a warehouse has the same
// roles as archiving it.
//
// acceptance: OPNAME-18
func TestStocktakePolicy_ManagersOnly(t *testing.T) {
	t.Parallel()
	policy := auth.BuildPolicy()
	for _, rpc := range []string{
		"StartStocktake", "AddBatchesToSession", "AddAllInStockBatches", "RecordCount", "SetLineDisposition",
		"RemoveLine", "CompleteStocktake", "VoidStocktake", "ListStocktakes", "GetStocktake", "GetStocktakeSummary",
	} {
		proc := "/stocktake_iface.v1.StocktakeService/" + rpc
		p, ok := policy[proc]
		require.True(t, ok, "missing procedure %s", proc)
		require.ElementsMatch(t, []string{"OWNER", "PHARMACIST"}, roleNames(p.AllowedRoles), proc)
	}

	archive := policy["/warehouse_iface.v1.WarehouseService/ArchiveWarehouse"]
	unarchive, ok := policy["/warehouse_iface.v1.WarehouseService/UnarchiveWarehouse"]
	require.True(t, ok)
	require.ElementsMatch(t, roleNames(archive.AllowedRoles), roleNames(unarchive.AllowedRoles))
}

func roleNames(m map[string]struct{}) []string {
	out := make([]string, 0, len(m))
	for r := range m {
		out = append(out, r)
	}
	return out
}
