package common_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/justmart/backend/internal/service/common"
)

// acceptance: RESTO-80
func TestNextPartAmount_OddRupiahOnTheEarlierParts(t *testing.T) {
	t.Parallel()
	// 10.000 in 3: 3.334, then 3.333, then the rest.
	require.Equal(t, int64(3_334), common.NextPartAmount(10_000, 0, 3, 0))
	require.Equal(t, int64(3_333), common.NextPartAmount(10_000, 3_334, 3, 1))
	require.Equal(t, int64(3_333), common.NextPartAmount(10_000, 6_667, 3, 2))
	// The mockup's 324.450 in 5: 64.890 each.
	require.Equal(t, int64(64_890), common.NextPartAmount(324_450, 0, 5, 0))
	// The last part is the exact rest; nothing left is 0.
	require.Equal(t, int64(7), common.NextPartAmount(100, 93, 4, 3))
	require.Zero(t, common.NextPartAmount(100, 100, 4, 4))
	require.Zero(t, common.NextPartAmount(0, 0, 2, 0))
}
