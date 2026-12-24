package user

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	userifacev1 "github.com/justmart/backend/gen/user_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
)

// UpdateUserRole changes a user's role. The last active Pemilik cannot be
// given another role (user.last_owner, last_owner.go).
func (s *UserService) UpdateUserRole(
	ctx context.Context,
	req *connect.Request[userifacev1.UpdateUserRoleRequest],
) (*connect.Response[userifacev1.UpdateUserRoleResponse], error) {
	roleStr, err := roleFromProto(req.Msg.Role)
	if err != nil {
		return nil, errs.Required("user.role_required", "role")
	}
	if err := s.validateRoleForMode(ctx, roleStr); err != nil {
		return nil, err
	}

	var user *model.User
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var err error
		if user, err = lockUser(tx, req.Msg.UserId); err != nil {
			return err
		}
		if roleStr != roleOwner {
			if err := guardLastOwner(tx, user); err != nil {
				return err
			}
		}
		if err := tx.Model(user).Update("role", roleStr).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	user.Role = roleStr
	return connect.NewResponse(&userifacev1.UpdateUserRoleResponse{User: UserToProto(user)}), nil
}
