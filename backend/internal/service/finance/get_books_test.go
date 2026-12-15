package finance_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
)

func TestGetBooks_OpenByDefaultThenClosed(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	resp, err := e.svc.GetBooks(e.ctx, connect.NewRequest(&pb.GetBooksRequest{}))
	require.NoError(t, err)
	require.Empty(t, resp.Msg.ClosedThrough)
	require.Zero(t, resp.Msg.ClosedAt)

	day := e.closeThrough(t, 1)
	resp, err = e.svc.GetBooks(e.ctx, connect.NewRequest(&pb.GetBooksRequest{}))
	require.NoError(t, err)
	require.Equal(t, day, resp.Msg.ClosedThrough)
	require.NotZero(t, resp.Msg.ClosedAt)
}
