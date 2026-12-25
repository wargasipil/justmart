package user_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	authifacev1 "github.com/justmart/backend/gen/auth_iface/v1"
	userifacev1 "github.com/justmart/backend/gen/user_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/servicetest"
	usersvc "github.com/justmart/backend/internal/service/user"
)

// Typed errors (docs/errors.md, card E5): Pengguna / Profil / reset refusals
// carry the field, the limit, the user that has an email, the role that is
// not in the shop's pack and the reset token's dates.
// acceptance: ERR-45
func TestTypedErrors_UserRefusalsCarryData(t *testing.T) {
	t.Parallel()
	db, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, db, cfg)
	ownerCtx := servicetest.OwnerCtx(context.Background(), ownerID)
	svc := usersvc.NewUserService(db)

	first, err := svc.CreateUser(ownerCtx, connect.NewRequest(&userifacev1.CreateUserRequest{
		Email: "kasir@test.local", Name: "Sinta", Password: "supersecret1", Role: authifacev1.Role_ROLE_CASHIER,
	}))
	require.NoError(t, err)

	_, err = svc.CreateUser(ownerCtx, connect.NewRequest(&userifacev1.CreateUserRequest{
		Email: "kasir@test.local", Name: "Lain", Password: "supersecret1", Role: authifacev1.Role_ROLE_CASHIER,
	}))
	require.Equal(t, connect.CodeAlreadyExists, connect.CodeOf(err))
	tk := errs.CommonOf(err).GetTaken()
	require.Equal(t, "user.email_taken", errs.Token(err))
	require.Equal(t, "email", tk.GetField())
	require.Equal(t, first.Msg.User.Id, tk.GetOtherId())
	require.Equal(t, "Sinta", tk.GetOtherName())

	_, err = svc.CreateUser(ownerCtx, connect.NewRequest(&userifacev1.CreateUserRequest{
		Email: "x@test.local", Password: "short", Role: authifacev1.Role_ROLE_CASHIER,
	}))
	f := errs.CommonOf(err).GetInvalidField()
	require.Equal(t, "user.password_too_short", errs.Token(err))
	require.Equal(t, "password", f.GetField())
	require.Equal(t, "min_len", f.GetRule())
	require.EqualValues(t, 8, f.GetMin())

	// Apoteker in a retail shop: the role and the shop's type.
	require.NoError(t, common.SetBussinessType(context.Background(), db, common.BussinessTypeRetail))
	_, err = svc.CreateUser(ownerCtx, connect.NewRequest(&userifacev1.CreateUserRequest{
		Email: "apt@test.local", Password: "supersecret1", Role: authifacev1.Role_ROLE_APOTEKER,
	}))
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
	d, ok := errs.Detail[*userifacev1.UserServiceErr](err)
	require.True(t, ok)
	require.Equal(t, "APOTEKER", d.GetRoleNotInPack().GetRole())
	require.Equal(t, "retail", d.GetRoleNotInPack().GetBusinessType())

	// A cashier changing another user's password: not allowed.
	cashierCtx := servicetest.CtxAs(context.Background(), "CASHIER", first.Msg.User.Id)
	_, err = svc.ChangePassword(cashierCtx, connect.NewRequest(&userifacev1.ChangePasswordRequest{UserId: ownerID, NewPassword: "supersecret2"}))
	require.Equal(t, connect.CodePermissionDenied, connect.CodeOf(err))
	require.Equal(t, "change_password", errs.CommonOf(err).GetNotAllowed().GetAction())

	// Wrong current password.
	_, err = svc.ChangePassword(cashierCtx, connect.NewRequest(&userifacev1.ChangePasswordRequest{OldPassword: "wrong-one", NewPassword: "supersecret2"}))
	require.Equal(t, "auth.current_password_wrong", errs.Token(err))
	d, _ = errs.Detail[*userifacev1.UserServiceErr](err)
	require.NotNil(t, d.GetCurrentPasswordWrong())

	// A used reset token says when it was used.
	issued, err := svc.IssuePasswordResetToken(ownerCtx, connect.NewRequest(&userifacev1.IssuePasswordResetTokenRequest{UserId: first.Msg.User.Id}))
	require.NoError(t, err)
	require.NoError(t, redeem(svc, issued.Msg.Token, "brandnew123"))
	err = redeem(svc, issued.Msg.Token, "brandnew456")
	require.Equal(t, usersvc.ResetTokenUsed, errs.Token(err))
	d, _ = errs.Detail[*userifacev1.UserServiceErr](err)
	require.Greater(t, d.GetResetTokenUsed().GetUsedUnix(), int64(0))

	// An unknown user is the shared not-found.
	missing := "00000000-0000-0000-0000-00000000dead"
	_, err = svc.IssuePasswordResetToken(ownerCtx, connect.NewRequest(&userifacev1.IssuePasswordResetTokenRequest{UserId: missing}))
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(err))
	require.Equal(t, "user", errs.CommonOf(err).GetNotFound().GetEntity())
	require.Equal(t, missing, errs.CommonOf(err).GetNotFound().GetId())

	// An avatar over the limit carries it.
	_, err = svc.UploadAvatar(ownerCtx, connect.NewRequest(&userifacev1.UploadAvatarRequest{
		ImageData: fakeImage(usersvc.MaxAvatarBytes + 1), ThumbData: fakeThumb(10), ContentType: "image/jpeg",
	}))
	f = errs.CommonOf(err).GetInvalidField()
	require.Equal(t, "image", f.GetField())
	require.Equal(t, "max_bytes", f.GetRule())
	require.EqualValues(t, usersvc.MaxAvatarBytes, f.GetMax())
}
