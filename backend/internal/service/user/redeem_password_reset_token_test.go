package user_test

import (
	"context"
	"errors"
	"github.com/justmart/backend/internal/errs"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	authifacev1 "github.com/justmart/backend/gen/auth_iface/v1"
	userifacev1 "github.com/justmart/backend/gen/user_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/servicetest"
	usersvc "github.com/justmart/backend/internal/service/user"
)

// issueResetToken seeds a target user + an OWNER-issued reset token, returning
// the target's id and the raw token to redeem. Kept local to this test file.
func issueResetToken(t *testing.T, svc *usersvc.UserService, ownerCtx context.Context, email string) (string, string) {
	t.Helper()
	target, err := svc.CreateUser(context.Background(), connect.NewRequest(&userifacev1.CreateUserRequest{
		Email:    email,
		Password: "supersecret1",
		Role:     authifacev1.Role_ROLE_CASHIER,
	}))
	require.NoError(t, err)
	issued, err := svc.IssuePasswordResetToken(ownerCtx, connect.NewRequest(&userifacev1.IssuePasswordResetTokenRequest{
		UserId: target.Msg.User.Id,
	}))
	require.NoError(t, err)
	require.NotEmpty(t, issued.Msg.Token)
	return target.Msg.User.Id, issued.Msg.Token
}

func redeem(svc *usersvc.UserService, token, password string) error {
	_, err := svc.RedeemPasswordResetToken(context.Background(), connect.NewRequest(&userifacev1.RedeemPasswordResetTokenRequest{
		Token:       token,
		NewPassword: password,
	}))
	return err
}

// requireToken asserts a refusal's code and its stable token.
func requireToken(t *testing.T, err error, code connect.Code, token string) {
	t.Helper()
	require.Error(t, err)
	require.Equal(t, code, connect.CodeOf(err))
	var ce *connect.Error
	require.True(t, errors.As(err, &ce))
	require.Equal(t, token, ce.Message())
}

func passwordHashOf(t *testing.T, db *gorm.DB, userID string) string {
	t.Helper()
	var u model.User
	require.NoError(t, db.Where("id = ?", userID).First(&u).Error)
	return u.PasswordHash
}

// acceptance: RESET-1
func TestRedeemPasswordResetToken_Success(t *testing.T) {
	t.Parallel()
	gormDB, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	svc := usersvc.NewUserService(gormDB)
	ownerCtx := servicetest.OwnerCtx(context.Background(), ownerID)

	userID, raw := issueResetToken(t, svc, ownerCtx, "redeem@test.local")

	// Public RPC — no principal needed. Spaces around a pasted token are fine.
	require.NoError(t, redeem(svc, "  "+raw+"\n", "the-new-password1"))

	hash := passwordHashOf(t, gormDB, userID)
	require.NoError(t, auth.VerifyPassword(hash, "the-new-password1"))
	require.Error(t, auth.VerifyPassword(hash, "supersecret1"))
}

// acceptance: RESET-2
func TestRedeemPasswordResetToken_AlreadyUsed(t *testing.T) {
	t.Parallel()
	gormDB, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	svc := usersvc.NewUserService(gormDB)
	ownerCtx := servicetest.OwnerCtx(context.Background(), ownerID)

	userID, raw := issueResetToken(t, svc, ownerCtx, "redeem-twice@test.local")
	require.NoError(t, redeem(svc, raw, "the-new-password1"))

	// Replaying the same token is refused and keeps the first new password.
	requireToken(t, redeem(svc, raw, "another-new-password1"), connect.CodeFailedPrecondition, usersvc.ResetTokenUsed)
	require.NoError(t, auth.VerifyPassword(passwordHashOf(t, gormDB, userID), "the-new-password1"))
}

// acceptance: RESET-2
func TestRedeemPasswordResetToken_Expired(t *testing.T) {
	t.Parallel()
	gormDB, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	svc := usersvc.NewUserService(gormDB)
	ownerCtx := servicetest.OwnerCtx(context.Background(), ownerID)

	userID, raw := issueResetToken(t, svc, ownerCtx, "redeem-late@test.local")
	require.NoError(t, gormDB.Model(&model.PasswordResetToken{}).Where("user_id = ?", userID).
		Update("expires_at", time.Now().Add(-time.Minute)).Error)

	err := redeem(svc, raw, "the-new-password1")
	requireToken(t, err, connect.CodeFailedPrecondition, usersvc.ResetTokenExpired)
	// Typed (card E5): when it expired.
	d, ok := errs.Detail[*userifacev1.UserServiceErr](err)
	require.True(t, ok)
	require.Greater(t, d.GetResetTokenExpired().GetExpiredUnix(), time.Now().Add(-time.Hour).Unix())
	require.NoError(t, auth.VerifyPassword(passwordHashOf(t, gormDB, userID), "supersecret1"))
}

// acceptance: RESET-2
func TestRedeemPasswordResetToken_InvalidToken(t *testing.T) {
	t.Parallel()
	svc := usersvc.NewUserService(servicetest.NewDB(t, servicetest.NewConfig(t)))

	requireToken(t, redeem(svc, "deadbeefdeadbeefdeadbeefdeadbeef", "the-new-password1"), // no matching hash
		connect.CodeFailedPrecondition, usersvc.ResetTokenInvalid)
}

// acceptance: RESET-2
func TestRedeemPasswordResetToken_ShortPasswordOrNoToken(t *testing.T) {
	t.Parallel()
	svc := usersvc.NewUserService(servicetest.NewDB(t, servicetest.NewConfig(t)))

	err := redeem(svc, "anything", "short")
	requireToken(t, err, connect.CodeInvalidArgument, usersvc.ResetPasswordShort)
	// Typed (card E5): the field the form shows it on and the minimum.
	require.Equal(t, "next", errs.CommonOf(err).GetInvalidField().GetField())
	require.EqualValues(t, 8, errs.CommonOf(err).GetInvalidField().GetMin())
	requireToken(t, redeem(svc, "   ", "the-new-password1"), connect.CodeInvalidArgument, usersvc.ResetTokenRequired)
}
