package auth_test

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	_ "github.com/justmart/backend/gen/warehouse_iface/v1"
	"github.com/justmart/backend/internal/auth"
)

// Transfer requests are open to every role at the proto layer: who may
// request, approve, reject or cancel is a row-level rule on warehouse
// membership enforced in service/transfer (TRANSFER-14/15/20/21). Making a
// transfer directly stays OWNER + PHARMACIST. This pins both halves, and
// fails when a new TransferRequestService RPC is added without a decision.
//
// acceptance: TRANSFER-24
func TestTransferRequestPolicy_EveryRoleAsksDirectTransferStaysManagers(t *testing.T) {
	t.Parallel()
	policy := auth.BuildPolicy()
	all := []string{"OWNER", "PHARMACIST", "CASHIER", "APOTEKER"}
	rpcs := []string{"CreateTransferRequest", "ListTransferRequests", "GetTransferRequestsSummary",
		"GetTransferRequest", "ApproveTransferRequest", "RejectTransferRequest", "CancelTransferRequest"}
	seen := 0
	for proc := range policy {
		if strings.HasPrefix(proc, "/warehouse_iface.v1.TransferRequestService/") {
			seen++
		}
	}
	require.Equal(t, len(rpcs), seen, "a TransferRequestService RPC was added or removed: decide its roles here")
	for _, m := range rpcs {
		p, ok := policy["/warehouse_iface.v1.TransferRequestService/"+m]
		require.True(t, ok, m)
		require.False(t, p.Public, m)
		require.Len(t, p.AllowedRoles, len(all), m)
		for _, r := range all {
			require.Contains(t, p.AllowedRoles, r, m)
		}
	}
	for _, m := range []string{"CreateTransfer", "ListTransfers", "GetTransfer"} {
		p, ok := policy["/warehouse_iface.v1.StockTransferService/"+m]
		require.True(t, ok, m)
		require.Len(t, p.AllowedRoles, 2, m)
		require.Contains(t, p.AllowedRoles, "OWNER", m)
		require.Contains(t, p.AllowedRoles, "PHARMACIST", m)
	}
}
