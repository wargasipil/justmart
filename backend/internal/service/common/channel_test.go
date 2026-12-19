package common

import (
	"testing"

	"github.com/stretchr/testify/require"
)

// acceptance: RESTO-101
func TestChannelPriceAndCommission(t *testing.T) {
	t.Parallel()
	// The mockup: Rp 32.000 +19% = 38.080 -> Rp 38.000 (to Rp 500); +16% =
	// 37.120 -> Rp 37.000.
	require.Equal(t, int64(38_000), ChannelPrice(32_000, 1900, 500))
	require.Equal(t, int64(37_000), ChannelPrice(32_000, 1600, 500))
	// Half up: 26.250 -> 26.500 at Rp 500, 26.000 at Rp 1.000.
	require.Equal(t, int64(26_500), ChannelPrice(25_000, 500, 500))
	require.Equal(t, int64(26_000), ChannelPrice(25_000, 400, 1000))
	require.Equal(t, int64(26_000), ChannelPrice(25_000, 400, 1))
	// No markup: the Kasir price as it is (no rounding), and free stays free.
	require.Equal(t, int64(12_345), ChannelPrice(12_345, 0, 500))
	require.Equal(t, int64(0), ChannelPrice(0, 1900, 500))
	// A bad round_to is taken as Rp 1.
	require.Equal(t, int64(11_900), ChannelPrice(10_000, 1900, 0))

	// Commission: 20% of the total + Rp 1.000 per order (the mockup's GoFood).
	require.Equal(t, int64(8_600), ChannelCommission(38_000, 2000, 1000))
	require.Equal(t, int64(7_600), ChannelCommission(38_000, 2000, 0))
	// Half up on the percentage.
	require.Equal(t, int64(3), ChannelCommission(25, 1000, 0)) // 2.5 -> 3
	// Never more than the order; nothing on an empty order.
	require.Equal(t, int64(500), ChannelCommission(500, 2000, 1000))
	require.Equal(t, int64(0), ChannelCommission(0, 2000, 1000))
}
