package kitchen

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

// acceptance: RESTO-91
func TestStatusFrom_DiDapurSiapDiantar(t *testing.T) {
	t.Parallel()
	done := time.Date(2026, 12, 19, 19, 0, 0, 0, time.UTC)
	before := done.Add(-time.Minute)
	after := done.Add(time.Minute)
	require.Equal(t, OrderNone, StatusFrom(Track{}, nil))
	require.Equal(t, OrderInKitchen, StatusFrom(Track{Open: 1, Done: 2, LastDone: done}, &after))
	require.Equal(t, OrderReady, StatusFrom(Track{Done: 2, LastDone: done}, nil))
	// Served before a later round was done: Siap again.
	require.Equal(t, OrderReady, StatusFrom(Track{Done: 2, LastDone: done}, &before))
	require.Equal(t, OrderServed, StatusFrom(Track{Done: 2, LastDone: done}, &after))
	require.Equal(t, OrderServed, StatusFrom(Track{Done: 1, LastDone: done}, &done))
}

func TestOrderTypeWords(t *testing.T) {
	t.Parallel()
	require.Equal(t, "Makan di sini", OrderTypeWords("DINE_IN"))
	require.Equal(t, "Bawa pulang", OrderTypeWords("TAKEAWAY"))
	require.Equal(t, "Ojol", OrderTypeWords("OJOL"))
	require.Equal(t, "", OrderTypeWords(""))
}
