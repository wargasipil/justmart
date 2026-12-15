package finance_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

// acceptance: FIN-18
func TestListBookClosings_NewestFirstPaged(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	clock := time.Now()
	e.svc.SetClock(func() time.Time { return clock })
	first := e.closeThrough(t, 5)
	clock = clock.Add(time.Second)
	second := e.closeThrough(t, 2)
	clock = clock.Add(time.Second)
	_, err := e.svc.ReopenBooks(e.ctx, connect.NewRequest(&pb.ReopenBooksRequest{Reason: "koreksi", ClosedThrough: first}))
	require.NoError(t, err)

	resp, err := e.svc.ListBookClosings(e.ctx, connect.NewRequest(&pb.ListBookClosingsRequest{}))
	require.NoError(t, err)
	require.Equal(t, int32(3), resp.Msg.Total)
	cs := resp.Msg.Closings
	require.True(t, cs[0].Reopen)
	require.Equal(t, "koreksi", cs[0].Reason)
	require.Equal(t, second, cs[1].ClosedThrough)
	require.Equal(t, first, cs[2].ClosedThrough)
	require.Empty(t, cs[2].PreviousClosedThrough)

	page, err := e.svc.ListBookClosings(e.ctx, connect.NewRequest(&pb.ListBookClosingsRequest{Limit: 1, Offset: 1}))
	require.NoError(t, err)
	require.Len(t, page.Msg.Closings, 1)
	require.Equal(t, second, page.Msg.Closings[0].ClosedThrough)
}
