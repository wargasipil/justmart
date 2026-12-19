package printer

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

// A line with menu options (card R6) prints its picks and kitchen note under
// it, cut to the paper width; a line without prints as before.
// acceptance: RESTO-60
func TestRender_LineOptionsAndNote(t *testing.T) {
	t.Parallel()
	r := Receipt{
		Items: []ReceiptLine{
			{Qty: 2, UnitName: "porsi", Name: "Nasi Goreng Kampung", LineTotal: 72_000,
				Options: []string{"Level 3", "Telur ceplok"}, Note: "tanpa bawang"},
			{Qty: 1, UnitName: "porsi", Name: "Es Teh", LineTotal: 8_000},
		},
		Subtotal: 80_000, Total: 80_000, Paid: 80_000, Payment: "CASH",
	}
	out := string(Render(r, Settings{Width: 32}))
	require.Contains(t, out, "  Level 3, Telur ceplok")
	require.Contains(t, out, "  Catatan: tanpa bawang")
	require.Equal(t, 1, strings.Count(out, "Catatan:"), "only the line with a note")

	long := Receipt{Items: []ReceiptLine{{Qty: 1, Name: "Nasi", LineTotal: 1, Note: strings.Repeat("x", 80)}}, Total: 1, Paid: 1, Payment: "CASH"}
	for _, l := range strings.Split(string(Render(long, Settings{Width: 32})), "\n") {
		if strings.Contains(l, "Catatan") {
			require.LessOrEqual(t, len([]rune(strings.TrimRight(l, "\r"))), 32)
		}
	}
}
