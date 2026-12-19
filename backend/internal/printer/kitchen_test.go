package printer

import (
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

// visible strips the ESC/POS control sequences, leaving what prints.
func visible(b []byte) string {
	var out strings.Builder
	for i := 0; i < len(b); i++ {
		switch b[i] {
		case esc:
			if i+1 < len(b) && b[i+1] == '@' {
				i++
			} else {
				i += 2
			}
		case gs:
			i += 2
		default:
			out.WriteByte(b[i])
		}
	}
	return out.String()
}

// acceptance: RESTO-94
func TestRenderKitchenTicket_LayoutOfTheMockup(t *testing.T) {
	t.Parallel()
	at := time.Date(2026, 12, 19, 19, 47, 0, 0, time.Local)
	got := visible(RenderKitchenTicket(KitchenTicket{
		Station: "Dapur", Table: "4", QueueNo: 31, OrderType: "Makan di sini", Round: 2, At: at, Waiter: "Andi",
		Lines: []KitchenTicketLine{
			{Qty: 2, Name: "Nasi Goreng Kampung", Unit: "porsi", Options: []string{"Level 3", "Telur ceplok"}, Note: "tanpa bawang"},
			{Qty: 1, Name: "Mie Goreng Jawa", Options: []string{"Level 1"}},
		},
	}, 32))
	for _, want := range []string{
		"DAPUR\n", "MEJA 4\n", "Ronde 2 - 19:47 - Andi\n",
		"2x Nasi Goreng Kampung\n", "  - Level 3\n", "  - Telur ceplok\n", "  * tanpa bawang\n",
		"1x Mie Goreng Jawa\n", "#A-031 - Makan di sini\n",
	} {
		require.Contains(t, got, want)
	}
	require.NotContains(t, got, "BATAL")
	require.NotContains(t, got, "(porsi)")

	// A counter order: the queue number is the big line.
	counter := visible(RenderKitchenTicket(KitchenTicket{Station: "Bar", QueueNo: 32, OrderType: "Bawa pulang", Round: 1,
		Lines: []KitchenTicketLine{{Qty: 4, Name: "Es Kopi Susu", Unit: "gelas"}}}, 32))
	require.Contains(t, counter, "A-032\n")
	require.Contains(t, counter, "4x Es Kopi Susu (gelas)\n")

	// BATAL: boxed, who and why, no round.
	batal := visible(RenderKitchenTicket(KitchenTicket{Station: "Dapur", Void: true, Table: "4", QueueNo: 31, At: at.Add(5 * time.Minute),
		Actor: "Dewi", Reason: "tamu ganti pesanan", Reprint: true,
		Lines: []KitchenTicketLine{{Qty: 1, Name: "Mie Goreng Jawa"}}}, 32))
	for _, want := range []string{"BATAL\n", "MEJA 4\n", "19:52 - oleh Dewi\n", "1x Mie Goreng Jawa\n", "alasan: tamu ganti pesanan\n", "CETAK ULANG\n", "#A-031\n"} {
		require.Contains(t, batal, want)
	}
	require.NotContains(t, batal, "Ronde")

	// A long dish name wraps inside the paper width.
	long := visible(RenderKitchenTicket(KitchenTicket{Station: "Dapur", QueueNo: 1,
		Lines: []KitchenTicketLine{{Qty: 1, Name: "Nasi Goreng Spesial Kampung Pedas Gila Dengan Telur"}}}, 32))
	for _, l := range strings.Split(long, "\n") {
		require.LessOrEqual(t, len([]rune(l)), 32, l)
	}
}
