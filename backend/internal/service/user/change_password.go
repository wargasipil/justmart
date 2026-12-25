package user

import (
	"context"
	"time"

	"github.com/justmart/backend/internal/errs"
	"gorm.io/gorm"

	"connectrpc.com/connect"

	userifacev1 "github.com/justmart/backend/gen/user_iface/v1"
	"github.com/justmart/backend/internal/auth"
)

func (s *UserService) ChangePassword(
	ctx context.Context,
	req *connect.Request[userifacev1.ChangePasswordRequest],
) (*connect.Response[userifacev1.ChangePasswordResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	if err := checkNewPassword(req.Msg.NewPassword, "auth.password_too_short", "auth.password_weak", "next"); err != nil {
		return nil, err
	}

	targetID := req.Msg.UserId
	isSelf := targetID == "" || targetID == caller.UserID
	if !isSelf && caller.Role != roleOwner {
		return nil, errs.NotAllowed("user.change_password_not_allowed", "change_password")
	}
	if isSelf {
		targetID = caller.UserID
	}

	target, err := s.loadByID(ctx, targetID)
	if err != nil {
		return nil, err
	}
	if isSelf {
		if err := auth.VerifyPassword(target.PasswordHash, req.Msg.OldPassword); err != nil {
			return nil, userErr(connect.CodeUnauthenticated, "auth.current_password_wrong", &userifacev1.UserServiceErr{
				Error: &userifacev1.UserServiceErr_CurrentPasswordWrong{CurrentPasswordWrong: &userifacev1.CurrentPasswordWrongErr{}},
			})
		}
	}

	hash, err := auth.HashPassword(req.Msg.NewPassword)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	// A new password ends the account's other sessions (card BF2): every
	// device is signed out, except the one changing its OWN password (its
	// refresh token names its family, which is kept; its access token is
	// cut too and refreshes silently). The owner setting someone else's
	// password signs that person out everywhere.
	now := time.Now()
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(target).Update("password_hash", hash).Error; err != nil {
			return err
		}
		keep := ""
		if isSelf {
			f, err := auth.FamilyOfToken(tx, target.ID, req.Msg.RefreshToken)
			if err != nil {
				return err
			}
			keep = f
		}
		_, err := auth.RevokeUserFamilies(tx, target.ID, keep, auth.RevokePasswordChanged, now)
		return err
	})
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	s.cutAccess(target.ID, now)
	return connect.NewResponse(&userifacev1.ChangePasswordResponse{}), nil
}
