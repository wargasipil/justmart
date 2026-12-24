package printer

import (
	"testing"

	"github.com/stretchr/testify/require"
)

// A Tempo (credit) receipt prints "Uang muka" (Rp 0 with none), "Sisa" and
// "Jatuh tempo" in place of the Bayar line.
// acceptance: CREDIT-24
func TestRender_TempoReceipt(t *testing.T) {
	t.Parallel()
	items := []ReceiptLine{{Qty: 2, UnitName: "kg", Name: "Gula", LineTotal: 36_000}}
	out := string(Render(Receipt{
		Items: items, Subtotal: 36_000, Total: 36_000, Customer: "Bu Tini",
		Credit: true, Outstanding: 36_000, DueDate: "2027-01-07",
	}, Settings{Width: 32}))
	require.Regexp(t, `Uang muka\s+Rp 0\b`, out)
	require.Regexp(t, `Sisa\s+Rp 36\.000`, out)
	require.Regexp(t, `Jatuh tempo\s+07-01-2027`, out)
	require.NotContains(t, out, "Bayar (")
	require.NotContains(t, out, "Kembali")

	nonCash := string(Render(Receipt{
		Items: items, Subtotal: 36_000, Total: 36_000, Paid: 10_000, Payment: "NON_CASH",
		Credit: true, DownPayment: 10_000, Outstanding: 26_000, DueDate: "2027-01-07",
	}, Settings{Width: 32}))
	require.Regexp(t, `Uang muka \(Non-tunai\)\s+Rp 10\.000`, nonCash)
	require.Regexp(t, `Sisa\s+Rp 26\.000`, nonCash)
}
