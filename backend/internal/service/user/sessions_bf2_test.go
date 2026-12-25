package user_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	authifacev1 "github.com/justmart/backend/gen/auth_iface/v1"
	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	userifacev1 "github.com/justmart/backend/gen/user_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/service/servicetest"
	usersvc "github.com/justmart/backend/internal/service/user"
)

// card BF2 (v2.1.1): one password rule, and ending sessions.

type sessEnv struct {
	db      *gorm.DB
	svc     *usersvc.UserService
	issuer  *auth.Issuer
	refresh *auth.RefreshIssuer
	ownerID string
	owner   context.Context
}

func newSessEnv(t *testing.T) *sessEnv {
	t.Helper()
	db, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, db, cfg)
	issuer := &auth.Issuer{Secret: []byte("test-secret-bf2"), TTL: time.Hour}
	svc := usersvc.NewUserService(db)
	svc.SetIssuer(issuer)
	return &sessEnv{
		db: db, svc: svc, issuer: issuer,
		refresh: &auth.RefreshIssuer{DB: db, TTL: 24 * time.Hour},
		ownerID: ownerID, owner: servicetest.OwnerCtx(context.Background(), ownerID),
	}
}

func (e *sessEnv) cashier(t *testing.T, email string) string {
	t.Helper()
	r, err := e.svc.CreateUser(e.owner, connect.NewRequest(&userifacev1.CreateUserRequest{
		Email: email, Name: "Kasir", Password: "kasir12345", Role: authifacev1.Role_ROLE_CASHIER,
	}))
	require.NoError(t, err)
	return r.Msg.User.Id
}

// device signs userID in once: an access token issued a second ago and a
// refresh token.
func (e *sessEnv) device(t *testing.T, userID string) (access, refresh string) {
	t.Helper()
	access, _, err := e.issuer.Issue(userID, "CASHIER")
	require.NoError(t, err)
	refresh, _, err = e.refresh.Mint(context.Background(), userID, nil, nil, "test")
	require.NoError(t, err)
	return access, refresh
}

func requireRule(t *testing.T, err error, token, rule string) {
	t.Helper()
	require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err))
	require.Equal(t, token, errs.Token(err))
	c, ok := errs.Detail[*errorifacev1.CommonErr](err)
	require.True(t, ok)
	require.Equal(t, rule, c.GetInvalidField().GetRule())
}

// The same rule everywhere: 8 characters, letters and numbers.
// acceptance: PROF-9
func TestPasswordRule_SameEverywhere(t *testing.T) {
	t.Parallel()
	e := newSessEnv(t)
	kasir := e.cashier(t, "rule@test.local")

	_, err := e.svc.CreateUser(e.owner, connect.NewRequest(&userifacev1.CreateUserRequest{
		Email: "x@test.local", Name: "X", Password: "abcdefgh", Role: authifacev1.Role_ROLE_CASHIER,
	}))
	requireRule(t, err, "user.password_weak", "letters_digits")
	_, err = e.svc.CreateUser(e.owner, connect.NewRequest(&userifacev1.CreateUserRequest{
		Email: "x@test.local", Name: "X", Password: "a1", Role: authifacev1.Role_ROLE_CASHIER,
	}))
	requireRule(t, err, "user.password_too_short", "min_len")

	// The owner setting a user's password.
	_, err = e.svc.ChangePassword(e.owner, connect.NewRequest(&userifacev1.ChangePasswordRequest{UserId: kasir, NewPassword: "12345678"}))
	requireRule(t, err, "auth.password_weak", "letters_digits")
	// Profil (own password).
	_, err = e.svc.ChangePassword(e.owner, connect.NewRequest(&userifacev1.ChangePasswordRequest{OldPassword: servicetest.OwnerPassword, NewPassword: "hanyahuruf"}))
	requireRule(t, err, "auth.password_weak", "letters_digits")
	// /reset.
	tok, err := e.svc.IssuePasswordResetToken(e.owner, connect.NewRequest(&userifacev1.IssuePasswordResetTokenRequest{UserId: kasir}))
	require.NoError(t, err)
	_, err = e.svc.RedeemPasswordResetToken(context.Background(), connect.NewRequest(&userifacev1.RedeemPasswordResetTokenRequest{Token: tok.Msg.Token, NewPassword: "00000000"}))
	requireRule(t, err, "password_reset.password_weak", "letters_digits")

	// Letters and numbers pass on every path.
	_, err = e.svc.ChangePassword(e.owner, connect.NewRequest(&userifacev1.ChangePasswordRequest{UserId: kasir, NewPassword: "Baru2026x"}))
	require.NoError(t, err)
}

// A password change ends the account's other sessions.
// acceptance: PROF-10
func TestPasswordChange_EndsOtherSessions(t *testing.T) {
	t.Parallel()
	e := newSessEnv(t)
	kasir := e.cashier(t, "sess@test.local")
	time.Sleep(1100 * time.Millisecond) // tokens before the change are a second older (iat is in seconds)

	// Two devices of the cashier; the owner sets a new password: both end.
	accA, refA := e.device(t, kasir)
	_, refB := e.device(t, kasir)
	time.Sleep(1100 * time.Millisecond)
	_, err := e.svc.ChangePassword(e.owner, connect.NewRequest(&userifacev1.ChangePasswordRequest{UserId: kasir, NewPassword: "Baru2026x"}))
	require.NoError(t, err)
	_, err = e.issuer.Parse(accA)
	require.ErrorIs(t, err, auth.ErrTokenRevoked, "the open page's access token is refused at once")
	for _, r := range []string{refA, refB} {
		_, _, _, _, err = e.refresh.Rotate(context.Background(), r, "test")
		require.Equal(t, connect.CodeUnauthenticated, connect.CodeOf(err))
		c, _ := errs.Detail[*errorifacev1.CommonErr](err)
		require.Equal(t, auth.RevokePasswordChanged, c.GetUnauthenticated().GetReason(), "says why, not the stolen-token alarm")
	}
	// A new sign-in works.
	acc2, ref2 := e.device(t, kasir)
	_, err = e.issuer.Parse(acc2)
	require.NoError(t, err)

	// Own change from Profil keeps THIS device, ends the other one.
	time.Sleep(1100 * time.Millisecond)
	_, refOther := e.device(t, kasir)
	kasirCtx := servicetest.CtxAs(context.Background(), "CASHIER", kasir)
	time.Sleep(1100 * time.Millisecond)
	_, err = e.svc.ChangePassword(kasirCtx, connect.NewRequest(&userifacev1.ChangePasswordRequest{
		OldPassword: "Baru2026x", NewPassword: "Lagi2026y", RefreshToken: ref2,
	}))
	require.NoError(t, err)
	newRaw, _, _, _, err := e.refresh.Rotate(context.Background(), ref2, "test")
	require.NoError(t, err, "this device refreshes silently")
	require.NotEmpty(t, newRaw)
	_, _, _, _, err = e.refresh.Rotate(context.Background(), refOther, "test")
	require.Equal(t, connect.CodeUnauthenticated, connect.CodeOf(err))

	// /reset ends every session.
	time.Sleep(1100 * time.Millisecond)
	_, refR := e.device(t, kasir)
	tok, err := e.svc.IssuePasswordResetToken(e.owner, connect.NewRequest(&userifacev1.IssuePasswordResetTokenRequest{UserId: kasir}))
	require.NoError(t, err)
	_, err = e.svc.RedeemPasswordResetToken(context.Background(), connect.NewRequest(&userifacev1.RedeemPasswordResetTokenRequest{Token: tok.Msg.Token, NewPassword: "Reset2026z"}))
	require.NoError(t, err)
	_, _, _, _, err = e.refresh.Rotate(context.Background(), refR, "test")
	require.Equal(t, connect.CodeUnauthenticated, connect.CodeOf(err))
}

// Deactivating a user signs them out at once, and stays so after a restart.
// acceptance: PROF-11
func TestDeactivate_EndsSessionsAtOnce(t *testing.T) {
	t.Parallel()
	e := newSessEnv(t)
	kasir := e.cashier(t, "off@test.local")
	acc, ref := e.device(t, kasir)
	_, err := e.issuer.Parse(acc)
	require.NoError(t, err)
	time.Sleep(1100 * time.Millisecond)

	_, err = e.svc.SetUserActive(e.owner, connect.NewRequest(&userifacev1.SetUserActiveRequest{UserId: kasir, Active: false}))
	require.NoError(t, err)
	_, err = e.issuer.Parse(acc)
	require.ErrorIs(t, err, auth.ErrTokenRevoked)
	_, _, _, _, err = e.refresh.Rotate(context.Background(), ref, "test")
	require.Equal(t, connect.CodePermissionDenied, connect.CodeOf(err))
	require.Equal(t, "auth.account_disabled", errs.Token(err))

	// After a restart (a fresh issuer) the cut-off is rebuilt from the database.
	fresh := &auth.Issuer{Secret: e.issuer.Secret, TTL: time.Hour}
	acc2, _, err := fresh.Issue(kasir, "CASHIER") // stands for a token issued before the restart
	require.NoError(t, err)
	time.Sleep(1100 * time.Millisecond)
	require.NoError(t, auth.RestoreUserCuts(context.Background(), e.db, fresh))
	_, err = fresh.Parse(acc2)
	require.ErrorIs(t, err, auth.ErrTokenRevoked)
}
