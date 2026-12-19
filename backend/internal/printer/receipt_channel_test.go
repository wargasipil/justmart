package printer

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

// An ojol order's receipt (card R9) names its channel, the platform's order
// number and that the platform paid: "Bayar (GoFood)", no change line.
// acceptance: RESTO-105
func TestRender_ChannelOrder(t *testing.T) {
	t.Parallel()
	out := string(Render(Receipt{
		Items:    []ReceiptLine{{Qty: 1, Name: "Nasi Goreng", LineTotal: 38_000}},
		Subtotal: 38_000, Total: 38_000, Paid: 38_000, Payment: "NON_CASH",
		QueueNo: 31, OrderName: "Budi", OrderType: "Ojol", Channel: "GoFood", ChannelRef: "GF-8812",
	}, Settings{Width: 32}))
	require.Contains(t, out, "Pesanan: Ojol - GoFood")
	require.Contains(t, out, "No. GoFood: GF-8812")
	require.Contains(t, out, "Bayar (GoFood)")
	require.False(t, strings.Contains(out, "Kembali"))
}
