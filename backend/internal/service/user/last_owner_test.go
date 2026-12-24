package user_test

import (
	"context"
	"errors"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	authifacev1 "github.com/justmart/backend/gen/auth_iface/v1"
	userifacev1 "github.com/justmart/backend/gen/user_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/servicetest"
	usersvc "github.com/justmart/backend/internal/service/user"
)

func requireLastOwner(t *testing.T, err error, ownerID string) {
	t.Helper()
	require.Error(t, err)
	var ce *connect.Error
	require.True(t, errors.As(err, &ce))
	require.Equal(t, connect.CodeFailedPrecondition, ce.Code())
	require.Equal(t, "user.last_owner", ce.Message())
	d, ok := errs.Detail[*userifacev1.UserServiceErr](err)
	require.True(t, ok, "typed detail")
	require.Equal(t, ownerID, d.GetLastOwner().GetUserId())
	require.NotEmpty(t, d.GetLastOwner().GetUserName())
}

// The only active Pemilik can neither turn themselves off nor take another
// role; once a second Pemilik exists, either can.
// acceptance: ROLE-4
func TestLastOwner_CannotBeDeactivatedOrDemoted(t *testing.T) {
	t.Parallel()
	db, cfg := servicetest.New(t)
	owner := servicetest.EnsureOwner(t, db, cfg)
	svc := usersvc.NewUserService(db)
	ctx := servicetest.OwnerCtx(context.Background(), owner)

	_, err := svc.SetUserActive(ctx, connect.NewRequest(&userifacev1.SetUserActiveRequest{UserId: owner, Active: false}))
	requireLastOwner(t, err, owner)
	_, err = svc.UpdateUserRole(ctx, connect.NewRequest(&userifacev1.UpdateUserRoleRequest{UserId: owner, Role: authifacev1.Role_ROLE_CASHIER}))
	requireLastOwner(t, err, owner)
	var u model.User
	require.NoError(t, db.Where("id = ?", owner).First(&u).Error)
	require.True(t, u.Active)
	require.Equal(t, "OWNER", u.Role)

	// Keeping the role (OWNER -> OWNER) and turning on are always fine.
	_, err = svc.UpdateUserRole(ctx, connect.NewRequest(&userifacev1.UpdateUserRoleRequest{UserId: owner, Role: authifacev1.Role_ROLE_OWNER}))
	require.NoError(t, err)
	_, err = svc.SetUserActive(ctx, connect.NewRequest(&userifacev1.SetUserActiveRequest{UserId: owner, Active: true}))
	require.NoError(t, err)

	// A deactivated second owner does not count.
	second, err := svc.CreateUser(ctx, connect.NewRequest(&userifacev1.CreateUserRequest{
		Email: "owner2@test.local", Name: "Owner Dua", Password: "supersecret1", Role: authifacev1.Role_ROLE_OWNER,
	}))
	require.NoError(t, err)
	_, err = svc.SetUserActive(ctx, connect.NewRequest(&userifacev1.SetUserActiveRequest{UserId: second.Msg.User.Id, Active: false}))
	require.NoError(t, err)
	_, err = svc.SetUserActive(ctx, connect.NewRequest(&userifacev1.SetUserActiveRequest{UserId: owner, Active: false}))
	requireLastOwner(t, err, owner)

	// With a second active owner, the first may step down, and then the
	// second is the last one.
	_, err = svc.SetUserActive(ctx, connect.NewRequest(&userifacev1.SetUserActiveRequest{UserId: second.Msg.User.Id, Active: true}))
	require.NoError(t, err)
	_, err = svc.UpdateUserRole(ctx, connect.NewRequest(&userifacev1.UpdateUserRoleRequest{UserId: owner, Role: authifacev1.Role_ROLE_PHARMACIST}))
	require.NoError(t, err)
	_, err = svc.SetUserActive(ctx, connect.NewRequest(&userifacev1.SetUserActiveRequest{UserId: second.Msg.User.Id, Active: false}))
	requireLastOwner(t, err, second.Msg.User.Id)
}

// Other roles are untouched by the rule.
func TestLastOwner_OtherRolesUnaffected(t *testing.T) {
	t.Parallel()
	db, cfg := servicetest.New(t)
	owner := servicetest.EnsureOwner(t, db, cfg)
	svc := usersvc.NewUserService(db)
	ctx := servicetest.OwnerCtx(context.Background(), owner)
	c, err := svc.CreateUser(ctx, connect.NewRequest(&userifacev1.CreateUserRequest{
		Email: "kasir@test.local", Name: "Kasir", Password: "supersecret1", Role: authifacev1.Role_ROLE_CASHIER,
	}))
	require.NoError(t, err)
	_, err = svc.SetUserActive(ctx, connect.NewRequest(&userifacev1.SetUserActiveRequest{UserId: c.Msg.User.Id, Active: false}))
	require.NoError(t, err)
}

// `justmart reset-password`: a one-time token that /reset redeems, for any
// email case, and a locked-out (deactivated) owner is turned on again.
// acceptance: RESET-6
func TestIssueConsoleResetToken(t *testing.T) {
	t.Parallel()
	db, cfg := servicetest.New(t)
	owner := servicetest.EnsureOwner(t, db, cfg)
	svc := usersvc.NewUserService(db)
	require.NoError(t, db.Model(&model.User{}).Where("id = ?", owner).Update("active", false).Error)

	r, err := usersvc.IssueConsoleResetToken(context.Background(), db, "  "+upper(cfg.Bootstrap.OwnerEmail)+" ")
	require.NoError(t, err)
	require.Equal(t, owner, r.UserID)
	require.True(t, r.Reactivated)
	require.NotEmpty(t, r.Token)

	_, err = svc.RedeemPasswordResetToken(context.Background(), connect.NewRequest(&userifacev1.RedeemPasswordResetTokenRequest{
		Token: r.Token, NewPassword: "barusekali123",
	}))
	require.NoError(t, err)
	var u model.User
	require.NoError(t, db.Where("id = ?", owner).First(&u).Error)
	require.True(t, u.Active)

	_, err = usersvc.IssueConsoleResetToken(context.Background(), db, "nobody@test.local")
	require.Error(t, err)
	_, err = usersvc.IssueConsoleResetToken(context.Background(), db, " ")
	require.Error(t, err)
}

func upper(s string) string {
	b := []byte(s)
	for i, c := range b {
		if c >= 'a' && c <= 'z' {
			b[i] = c - 32
		}
	}
	return string(b)
}
