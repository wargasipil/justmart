package user

import (
	"context"
	"errors"
	"github.com/justmart/backend/internal/errs"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	userifacev1 "github.com/justmart/backend/gen/user_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// Reset-token refusals are typed errors (UserServiceErr) so the sign-in
// side's /reset page can tell the person what happened: a token it does not
// know, one already used, one past its 24 hours. They are FailedPrecondition,
// not Unauthenticated: the RPC is public, and Unauthenticated would make a
// signed-in browser's transport refresh its own session and retry.
const (
	ResetTokenRequired = "password_reset.token_required"
	ResetPasswordShort = "password_reset.password_too_short"
	ResetPasswordWeak  = "password_reset.password_weak"
	ResetTokenInvalid  = "password_reset.token_invalid"
	ResetTokenUsed     = "password_reset.token_used"
	ResetTokenExpired  = "password_reset.token_expired"
)

func (s *UserService) RedeemPasswordResetToken(
	ctx context.Context,
	req *connect.Request[userifacev1.RedeemPasswordResetTokenRequest],
) (*connect.Response[userifacev1.RedeemPasswordResetTokenResponse], error) {
	token := strings.TrimSpace(req.Msg.Token)
	if token == "" {
		return nil, errs.Required(ResetTokenRequired, "token")
	}
	if err := checkNewPassword(req.Msg.NewPassword, ResetPasswordShort, ResetPasswordWeak, "next"); err != nil {
		return nil, err
	}
	hash := hashResetToken(token)
	var resetUser string
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var row model.PasswordResetToken
		if err := tx.Where("token_hash = ?", hash).First(&row).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return errResetToken(ResetTokenInvalid, &userifacev1.UserServiceErr{
					Error: &userifacev1.UserServiceErr_ResetTokenInvalid{ResetTokenInvalid: &userifacev1.ResetTokenInvalidErr{}},
				})
			}
			return connect.NewError(connect.CodeInternal, err)
		}
		if row.UsedAt != nil {
			return errResetToken(ResetTokenUsed, &userifacev1.UserServiceErr{
				Error: &userifacev1.UserServiceErr_ResetTokenUsed{ResetTokenUsed: &userifacev1.ResetTokenUsedErr{UsedUnix: unixOrZero(row.UsedAt)}},
			})
		}
		if time.Now().After(row.ExpiresAt) {
			return errResetToken(ResetTokenExpired, &userifacev1.UserServiceErr{
				Error: &userifacev1.UserServiceErr_ResetTokenExpired{ResetTokenExpired: &userifacev1.ResetTokenExpiredErr{ExpiredUnix: row.ExpiresAt.Unix()}},
			})
		}
		newHash, err := auth.HashPassword(req.Msg.NewPassword)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		now := time.Now()
		if err := tx.Model(&model.User{}).Where("id = ?", row.UserID).
			Update("password_hash", newHash).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if err := tx.Model(&row).Update("used_at", now).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		// A new password signs the account out everywhere (card BF2).
		if _, err := auth.RevokeUserFamilies(tx, row.UserID, "", auth.RevokePasswordChanged, now); err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		resetUser = row.UserID
		return nil
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	s.cutAccess(resetUser, time.Now())
	return connect.NewResponse(&userifacev1.RedeemPasswordResetTokenResponse{}), nil
}
