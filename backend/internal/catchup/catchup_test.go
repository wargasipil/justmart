package catchup_test

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/justmart/backend/internal/catchup"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/servicetest"
)

// A database nothing of this build has run on has no mark; the first Run finds nothing and sets it, so a later
// boot only looks at what came after.
func TestRun_FirstBootSetsTheMark(t *testing.T) {
	t.Parallel()
	db, _ := servicetest.New(t)
	ctx := context.Background()

	mark, err := catchup.Mark(ctx, db)
	require.NoError(t, err)
	require.True(t, mark.IsZero())

	res, err := catchup.Run(ctx, db)
	require.NoError(t, err)
	require.False(t, res.Any())

	stored, err := common.GetEventsCaughtUpAt(ctx, db)
	require.NoError(t, err)
	require.WithinDuration(t, time.Now(), stored, time.Minute)
	mark, err = catchup.Mark(ctx, db)
	require.NoError(t, err)
	require.Equal(t, stored.Unix(), mark.Unix())
}
