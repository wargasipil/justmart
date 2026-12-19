package printer

import (
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

// A restaurant receipt (card R3) prints the queue number, the Servis line
// and one Bayar line per tender with the cash tender's change.
// acceptance: RESTO-38
func TestRender_ServiceChargeAndTenders(t *testing.T) {
	t.Parallel()
	r := Receipt{
		SaleNo: "INV-2026-0001", CompletedAt: time.Date(2026, 12, 18, 12, 0, 0, 0, time.Local),
		Items:    []ReceiptLine{{Qty: 1, UnitName: "porsi", Name: "Nasi Goreng", LineTotal: 110_000}},
		Subtotal: 110_000, ServiceCharge: 5_500, ServiceChargeBP: 500, Total: 115_500,
		Paid: 125_500, Payment: "SPLIT", Change: 10_000, QueueNo: 27, OrderName: "Rina",
		Tenders: []ReceiptTender{
			{Method: "CASH", Amount: 50_000, Received: 60_000},
			{Method: "QRIS", Amount: 65_500, Received: 65_500},
		},
	}
	out := string(Render(r, Settings{Width: 32}))
	require.Contains(t, out, "Antrian: A-027 Rina")
	require.Contains(t, out, "Servis 5%")
	require.Contains(t, out, "Bayar (Tunai)")
	require.Contains(t, out, "60.000")
	require.Contains(t, out, "Bayar (QRIS)")
	require.Contains(t, out, "65.500")
	require.Contains(t, out, "Kembali")
	require.NotContains(t, out, "Bayar (?)")

	// A plain sale prints as before: no Servis, no Antrian.
	plain := string(Render(Receipt{Items: r.Items, Subtotal: 110_000, Total: 110_000, Paid: 110_000, Payment: "NON_CASH"}, Settings{Width: 32}))
	require.False(t, strings.Contains(plain, "Servis") || strings.Contains(plain, "Antrian"))
	require.Contains(t, plain, "Bayar (Non-tunai)")
	require.NotContains(t, plain, "Pesanan:")

	// The Kasir resto's order type prints under the queue line (card R5).
	typed := string(Render(Receipt{Items: r.Items, Subtotal: 110_000, Total: 110_000, Paid: 110_000, Payment: "NON_CASH", QueueNo: 3, OrderType: "Bawa pulang"}, Settings{Width: 32}))
	require.Contains(t, typed, "Antrian: A-003")
	require.Contains(t, typed, "Pesanan: Bawa pulang")

	require.Equal(t, "7,5%", formatPercentBP(750))
	require.Equal(t, "10%", formatPercentBP(1000))
	require.Equal(t, "2,25%", formatPercentBP(225))
}
