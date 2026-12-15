package purchasing_test

import (
	"sort"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
)

// actionShop seeds one order in every position of the state machine for one
// supplier and returns their ids by name:
//
//	draft, sent, partial, owed (received, unpaid), closed (received, paid),
//	voided.
func actionShop(t *testing.T, e *poEnv, code string) (string, map[string]string) {
	t.Helper()
	sup := e.seedSupplier(t, code, "Supplier "+code)
	prod := e.seedProduct(t, code+"-p", "Product "+code, 1000)
	ids := map[string]string{}

	ids["draft"] = e.createPO(t, sup, prod, 5, 700).Id

	sent := e.createPO(t, sup, prod, 5, 700)
	e.sendPO(t, sent.Id)
	ids["sent"] = sent.Id

	partial := e.createPO(t, sup, prod, 10, 700)
	e.sendPO(t, partial.Id)
	_, err := e.receipts.CreateReceipt(e.ctx, connect.NewRequest(&purchasingifacev1.CreateReceiptRequest{
		PurchaseOrderId: partial.Id,
		Lines: []*purchasingifacev1.ReceiveLineInput{
			{PurchaseOrderItemId: partial.Items[0].Id, Qty: 4, ExpiryDate: "2099-12-31", BatchNumber: code + "-PART"},
		},
	}))
	require.NoError(t, err)
	ids["partial"] = partial.Id

	owed := e.createPO(t, sup, prod, 3, 700)
	e.sendPO(t, owed.Id)
	e.receiveFull(t, owed.Id, owed.Items[0].Id, 3, code+"-OWED")
	ids["owed"] = owed.Id

	closed := e.createPO(t, sup, prod, 2, 700)
	e.sendPO(t, closed.Id)
	e.receiveFull(t, closed.Id, closed.Items[0].Id, 2, code+"-CLOSED")
	_, err = e.payments.PayPurchase(e.ctx, connect.NewRequest(&purchasingifacev1.PayPurchaseRequest{
		PurchaseOrderId: closed.Id, Amount: 1400,
	}))
	require.NoError(t, err)
	require.Equal(t, purchasingifacev1.POStatus_PO_STATUS_CLOSED, e.getPO(t, closed.Id).Status)
	ids["closed"] = closed.Id

	voided := e.createPO(t, sup, prod, 1, 700)
	_, err = e.pos.VoidPurchaseOrder(e.ctx, connect.NewRequest(&purchasingifacev1.VoidPurchaseOrderRequest{Id: voided.Id}))
	require.NoError(t, err)
	ids["voided"] = voided.Id

	return sup, ids
}

func listIDs(t *testing.T, e *poEnv, req *purchasingifacev1.ListPurchaseOrdersRequest) []string {
	t.Helper()
	req.Limit = 100
	resp, err := e.pos.ListPurchaseOrders(e.ctx, connect.NewRequest(req))
	require.NoError(t, err)
	out := make([]string, 0, len(resp.Msg.Orders))
	for _, o := range resp.Msg.Orders {
		out = append(out, o.Id)
	}
	require.Equal(t, int(resp.Msg.Total), len(out))
	sort.Strings(out)
	return out
}

func sorted(ids ...string) []string {
	sort.Strings(ids)
	return ids
}

// acceptance: RESTOCK-10
func TestListPurchaseOrders_NeedsAction(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	_, ids := actionShop(t, e, "SUP-NA")

	got := listIDs(t, e, &purchasingifacev1.ListPurchaseOrdersRequest{NeedsAction: true})
	require.Equal(t, sorted(ids["draft"], ids["sent"], ids["partial"], ids["owed"]), got,
		"a draft, goods to come and a received order still owed need action; closed and voided do not")

	// The stat row describes the same set.
	sum := summaryFor(t, e, &purchasingifacev1.GetPurchaseOrdersSummaryRequest{NeedsAction: true})
	require.Equal(t, int64(4), sum.OrderCount)
	require.Equal(t, int64(4), sum.NeedsActionCount)

	// ANDed with a status: only the owed order is both received and in need.
	got = listIDs(t, e, &purchasingifacev1.ListPurchaseOrdersRequest{
		NeedsAction: true, Status: purchasingifacev1.POStatus_PO_STATUS_RECEIVED,
	})
	require.Equal(t, []string{ids["owed"]}, got)
}

// acceptance: RESTOCK-11
func TestGetPurchaseOrdersSummary_StatusCounts(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	sup, _ := actionShop(t, e, "SUP-SC")
	actionShop(t, e, "SUP-OTHER") // a second supplier the supplier filter must leave out

	counts := func(req *purchasingifacev1.GetPurchaseOrdersSummaryRequest) (map[purchasingifacev1.POStatus]int64, int64) {
		got := summaryFor(t, e, req)
		m := map[purchasingifacev1.POStatus]int64{}
		for _, c := range got.StatusCounts {
			m[c.Status] = c.Count
		}
		return m, got.NeedsActionCount
	}

	want := map[purchasingifacev1.POStatus]int64{
		purchasingifacev1.POStatus_PO_STATUS_DRAFT:              1,
		purchasingifacev1.POStatus_PO_STATUS_SENT:               1,
		purchasingifacev1.POStatus_PO_STATUS_PARTIALLY_RECEIVED: 1,
		purchasingifacev1.POStatus_PO_STATUS_RECEIVED:           1,
		purchasingifacev1.POStatus_PO_STATUS_CLOSED:             1,
		purchasingifacev1.POStatus_PO_STATUS_VOIDED:             1,
	}

	// The chip counts honour the other filters (supplier)...
	m, na := counts(&purchasingifacev1.GetPurchaseOrdersSummaryRequest{SupplierId: sup})
	require.Equal(t, want, m)
	require.Equal(t, int64(4), na)

	// ...but not the chip being looked at: picking "Draf" still counts every status.
	m, na = counts(&purchasingifacev1.GetPurchaseOrdersSummaryRequest{
		SupplierId: sup, Status: purchasingifacev1.POStatus_PO_STATUS_DRAFT, NeedsAction: true,
	})
	require.Equal(t, want, m)
	require.Equal(t, int64(4), na)

	// Each chip's count is what that chip lists.
	for status, n := range want {
		got := listIDs(t, e, &purchasingifacev1.ListPurchaseOrdersRequest{SupplierId: sup, Status: status})
		require.Len(t, got, int(n), status.String())
	}

	// Without a supplier filter, both shops count.
	m, na = counts(&purchasingifacev1.GetPurchaseOrdersSummaryRequest{})
	require.Equal(t, int64(2), m[purchasingifacev1.POStatus_PO_STATUS_DRAFT])
	require.Equal(t, int64(8), na)
}
