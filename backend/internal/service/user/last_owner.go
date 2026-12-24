package user

import (
	"errors"
	"strings"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	userifacev1 "github.com/justmart/backend/gen/user_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// The last active Pemilik (v2.0.3): a shop must always keep one active OWNER,
// or nobody can manage users, money or settings again. SetUserActive and
// UpdateUserRole refuse to deactivate or demote the last one (user.last_owner,
// FailedPrecondition, LastOwnerErr naming the user). There is no delete or
// archive RPC for users; deactivating is the archive.

// lockUser reads a user FOR UPDATE (Postgres; SQLite is single-writer).
func lockUser(tx *gorm.DB, id string) (*model.User, error) {
	if strings.TrimSpace(id) == "" {
		return nil, errUserIDRequired()
	}
	var u model.User
	err := common.RowLock(tx).Where("id = ?", id).First(&u).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, errUserNotFound(id)
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &u, nil
}

// guardLastOwner is called when u is about to stop being an active owner.
// It locks every active owner row (in id order, so two owners demoting each
// other at once serialize instead of both succeeding) and refuses when u is
// the only one.
func guardLastOwner(tx *gorm.DB, u *model.User) error {
	if u.Role != roleOwner || !u.Active {
		return nil
	}
	var ids []string
	if err := common.RowLock(tx).Model(&model.User{}).
		Where("role = ? AND active = ?", roleOwner, true).Order("id").Pluck("id", &ids).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	for _, id := range ids {
		if id != u.ID {
			return nil
		}
	}
	return errLastOwner(u)
}

func errLastOwner(u *model.User) *connect.Error {
	name := u.Name
	if name == "" {
		name = u.Email
	}
	return userErr(connect.CodeFailedPrecondition, "user.last_owner", &userifacev1.UserServiceErr{
		Error: &userifacev1.UserServiceErr_LastOwner{LastOwner: &userifacev1.LastOwnerErr{UserId: u.ID, UserName: name}},
	})
}
