package auth_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	userifacev1 "github.com/justmart/backend/gen/user_iface/v1"
	coreauth "github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	authsvc "github.com/justmart/backend/internal/service/auth"
	"github.com/justmart/backend/internal/service/servicetest"
)

// Typed errors of signing in (docs/errors.md, card E5): a wrong password and an
// unknown email are the SAME answer (never says whether the email has an
// account); a disabled account is said only after the right password; a
// locked-out email says how long to wait.
// acceptance: ERR-44
func TestTypedErrors_LoginRefusalsDoNotLeakTheEmail(t *testing.T) {
	t.Parallel()
	gormDB, cfg := servicetest.New(t)
	servicetest.EnsureOwner(t, gormDB, cfg)
	issuer := &coreauth.Issuer{Secret: []byte(cfg.Auth.JWTSecret), TTL: cfg.Auth.AccessTokenTTL}
	refresh := &coreauth.RefreshIssuer{DB: gormDB, TTL: cfg.Auth.RefreshTokenTTL}
	svc := authsvc.NewAuthService(gormDB, issuer, refresh, coreauth.NewLoginLimiter(3, time.Minute))
	ctx := context.Background()
	login := func(email, pw string) error {
		_, err := svc.Login(ctx, connect.NewRequest(&userifacev1.LoginRequest{Email: email, Password: pw}))
		return err
	}

	wrong := login(servicetest.OwnerEmail, "definitely-wrong")
	unknown := login("nobody@test.local", "definitely-wrong")
	for _, err := range []error{wrong, unknown} {
		require.Equal(t, connect.CodeUnauthenticated, connect.CodeOf(err))
		require.Equal(t, "auth.invalid_credentials", errs.Token(err))
		d, ok := errs.Detail[*userifacev1.AuthServiceErr](err)
		require.True(t, ok)
		require.NotNil(t, d.GetInvalidCredentials())
	}

	// An empty password is the shared required rule on "password".
	err := login(servicetest.OwnerEmail, "")
	require.Equal(t, "auth.credentials_required", errs.Token(err))
	require.Equal(t, "password", errs.CommonOf(err).GetInvalidField().GetField())

	// The bucket holds 3 tries; once they are used the email is locked and
	// the answer says how long to wait.
	for i := 0; i < 5 && connect.CodeOf(err) != connect.CodeResourceExhausted; i++ {
		err = login(servicetest.OwnerEmail, "definitely-wrong")
	}
	require.Equal(t, connect.CodeResourceExhausted, connect.CodeOf(err))
	require.Equal(t, "auth.too_many_attempts", errs.Token(err))
	d, _ := errs.Detail[*userifacev1.AuthServiceErr](err)
	require.Greater(t, d.GetTooManyAttempts().GetRetryAfterSeconds(), int32(0))
	require.LessOrEqual(t, d.GetTooManyAttempts().GetRetryAfterSeconds(), int32(60))

	// A disabled account: wrong password still reads as wrong credentials,
	// the right one says the account is off.
	u := model.User{Email: "off@test.local", Name: "Off", PasswordHash: mustHash(t, "supersecret1"), Role: "CASHIER", Active: false}
	require.NoError(t, gormDB.Create(&u).Error)
	require.NoError(t, gormDB.Model(&u).Update("active", false).Error)
	err = login("off@test.local", "nope-nope")
	require.Equal(t, "auth.invalid_credentials", errs.Token(err))
	err = login("off@test.local", "supersecret1")
	require.Equal(t, connect.CodePermissionDenied, connect.CodeOf(err))
	require.Equal(t, "auth.account_disabled", errs.Token(err))
}

func mustHash(t *testing.T, pw string) string {
	t.Helper()
	h, err := coreauth.HashPassword(pw)
	require.NoError(t, err)
	return h
}
