package user

import (
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	"gorm.io/gorm"
	"time"

	"connectrpc.com/connect"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	userifacev1 "github.com/justmart/backend/gen/user_iface/v1"
	"github.com/justmart/backend/internal/errs"
)

// The user service's typed errors (docs/errors.md, card E5): the token stays
// the Connect message; the detail is UserServiceErr or a shared CommonErr.
// Field names follow the token catalog (email, password, token, next,
// current, image, thumb, content_type).

// MinPasswordLen is the shortest password the app accepts.
const MinPasswordLen = 8

func userErr(code connect.Code, token string, e *userifacev1.UserServiceErr) *connect.Error {
	return errs.New(code, token, e)
}

func errPasswordShort(token, field string) *connect.Error {
	return errs.Invalid(token, &errorifacev1.InvalidFieldErr{Field: field, Rule: "min_len", Min: MinPasswordLen})
}

func errUserIDRequired() *connect.Error { return errs.Required("user.id_required", "user_id") }

func errUserNotFound(id string) *connect.Error {
	return errs.NotFound("user.not_found", "user", id, "")
}

func errResetToken(token string, e *userifacev1.UserServiceErr) *connect.Error {
	return userErr(connect.CodeFailedPrecondition, token, e)
}

func unixOrZero(t *time.Time) int64 {
	if t == nil {
		return 0
	}
	return t.Unix()
}

// errEmailTaken names the user that already has the email.
func errEmailTaken(db *gorm.DB, email string) *connect.Error {
	var u model.User
	_ = db.Select("id", "name", "email").Where("email = ?", email).Limit(1).Find(&u).Error
	other := u.Name
	if other == "" {
		other = u.Email
	}
	return errs.Taken("user.email_taken", "user", "email", email, u.ID, other)
}

// modeWord is config.yaml's word for a business type.
func modeWord(bt int32) string {
	switch bt {
	case common.BussinessTypePharmacyShop:
		return "pharmacy"
	case common.BussinessTypeRestaurant:
		return "restaurant"
	default:
		return "retail"
	}
}
