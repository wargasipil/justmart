package user

import (
	"context"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	userifacev1 "github.com/justmart/backend/gen/user_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// SetUserActive turns a user on or off. The last active Pemilik cannot be
// turned off (user.last_owner, last_owner.go).
func (s *UserService) SetUserActive(
	ctx context.Context,
	req *connect.Request[userifacev1.SetUserActiveRequest],
) (*connect.Response[userifacev1.SetUserActiveResponse], error) {
	var user *model.User
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var err error
		if user, err = lockUser(tx, req.Msg.UserId); err != nil {
			return err
		}
		if !req.Msg.Active {
			if err := guardLastOwner(tx, user); err != nil {
				return err
			}
		}
		if err := tx.Model(user).Update("active", req.Msg.Active).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	user.Active = req.Msg.Active
	// Switched off: their open sessions end now (card BF2). The access token
	// is cut; the next refresh is refused as auth.account_disabled, which
	// sends the screens to Masuk with that message.
	if !user.Active {
		s.cutAccess(user.ID, time.Now())
	}
	return connect.NewResponse(&userifacev1.SetUserActiveResponse{User: UserToProto(user)}), nil
}
