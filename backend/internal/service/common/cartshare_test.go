package common_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/justmart/backend/internal/service/common"
)

// The order discount spreads over the lines by net subtotal and adds up to
// the rupiah (card BF2).
// acceptance: RESTOCK-48
func TestCartDiscountShares(t *testing.T) {
	t.Parallel()
	require.Equal(t, []int64{600, 400}, common.CartDiscountShares(1000, []int64{6000, 4000}))
	// 100 over three equal lines: 34, 33, 33 (the leftover rupiah to the first).
	require.Equal(t, []int64{34, 33, 33}, common.CartDiscountShares(100, []int64{1000, 1000, 1000}))
	// Largest remainder wins the leftover: 10 x 1/3 = 3.33, 10 x 2/3 = 6.67.
	require.Equal(t, []int64{3, 7}, common.CartDiscountShares(10, []int64{100, 200}))
	// No discount, no lines, a free line, a discount above the subtotal.
	require.Equal(t, []int64{0, 0}, common.CartDiscountShares(0, []int64{5, 5}))
	require.Equal(t, []int64{}, common.CartDiscountShares(100, []int64{}))
	require.Equal(t, []int64{0, 100}, common.CartDiscountShares(100, []int64{0, 500}))
	require.Equal(t, []int64{300, 700}, common.CartDiscountShares(5000, []int64{300, 700}))
	// A very large order does not overflow.
	got := common.CartDiscountShares(4_000_000_000, []int64{9_000_000_000_000, 1_000_000_000_000})
	require.Equal(t, []int64{3_600_000_000, 400_000_000}, got)
}
