package user

import (
	"context"
	"github.com/justmart/backend/internal/errs"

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
	if len(req.Msg.NewPassword) < MinPasswordLen {
		return nil, errPasswordShort("auth.password_too_short", "next")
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
	if err := s.db.WithContext(ctx).Model(target).Update("password_hash", hash).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return connect.NewResponse(&userifacev1.ChangePasswordResponse{}), nil
}
