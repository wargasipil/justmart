package auth_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	userifacev1 "github.com/justmart/backend/gen/user_iface/v1"
	"github.com/justmart/backend/internal/service/servicetest"
)

// Each sign-in is one device; logging out of one drops it from the count.
// acceptance: PROF-1
func TestGetMySessions_CountsSignedInDevices(t *testing.T) {
	t.Parallel()
	svc, ownerID := newAuthSvcWithOwner(t)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)

	a := loginRefreshToken(t, svc)
	b := loginRefreshToken(t, svc)
	_ = loginRefreshToken(t, svc)

	resp, err := svc.GetMySessions(ctx, connect.NewRequest(&userifacev1.GetMySessionsRequest{RefreshToken: a}))
	require.NoError(t, err)
	require.Equal(t, int32(3), resp.Msg.Count)
	require.True(t, resp.Msg.Current)

	// A refresh rotates within the same device: still three.
	rot, err := svc.Refresh(context.Background(), connect.NewRequest(&userifacev1.RefreshRequest{RefreshToken: b}))
	require.NoError(t, err)
	resp, err = svc.GetMySessions(ctx, connect.NewRequest(&userifacev1.GetMySessionsRequest{RefreshToken: rot.Msg.RefreshToken}))
	require.NoError(t, err)
	require.Equal(t, int32(3), resp.Msg.Count)

	_, err = svc.Logout(context.Background(), connect.NewRequest(&userifacev1.LogoutRequest{RefreshToken: a}))
	require.NoError(t, err)
	resp, err = svc.GetMySessions(ctx, connect.NewRequest(&userifacev1.GetMySessionsRequest{RefreshToken: a}))
	require.NoError(t, err)
	require.Equal(t, int32(2), resp.Msg.Count)
	require.False(t, resp.Msg.Current)
}

// "Keluar dari semua" signs out every other device and keeps this one: the
// other devices' tokens no longer refresh, this device's still does.
// acceptance: PROF-2
func TestLogoutOtherSessions_KeepsThisDevice(t *testing.T) {
	t.Parallel()
	svc, ownerID := newAuthSvcWithOwner(t)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)

	mine := loginRefreshToken(t, svc)
	other1 := loginRefreshToken(t, svc)
	other2 := loginRefreshToken(t, svc)

	resp, err := svc.LogoutOtherSessions(ctx, connect.NewRequest(&userifacev1.LogoutOtherSessionsRequest{RefreshToken: mine}))
	require.NoError(t, err)
	require.Equal(t, int32(2), resp.Msg.Revoked)

	for _, raw := range []string{other1, other2} {
		_, err := svc.Refresh(context.Background(), connect.NewRequest(&userifacev1.RefreshRequest{RefreshToken: raw}))
		require.Equal(t, connect.CodeUnauthenticated, connect.CodeOf(err))
	}
	_, err = svc.Refresh(context.Background(), connect.NewRequest(&userifacev1.RefreshRequest{RefreshToken: mine}))
	require.NoError(t, err)

	count, err := svc.GetMySessions(ctx, connect.NewRequest(&userifacev1.GetMySessionsRequest{}))
	require.NoError(t, err)
	require.Equal(t, int32(1), count.Msg.Count)
}

// The session RPCs need a signed-in caller.
// acceptance: PROF-3
func TestSessions_Unauthenticated(t *testing.T) {
	t.Parallel()
	svc, _ := newAuthSvcWithOwner(t)
	_, err := svc.GetMySessions(context.Background(), connect.NewRequest(&userifacev1.GetMySessionsRequest{}))
	require.Equal(t, connect.CodeUnauthenticated, connect.CodeOf(err))
	_, err = svc.LogoutOtherSessions(context.Background(), connect.NewRequest(&userifacev1.LogoutOtherSessionsRequest{}))
	require.Equal(t, connect.CodeUnauthenticated, connect.CodeOf(err))
}
