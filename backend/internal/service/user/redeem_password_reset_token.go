package user

import (
	"context"
	"errors"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	userifacev1 "github.com/justmart/backend/gen/user_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// Reset-token refusals are stable tokens (common.TokenError) so the sign-in
// side's /reset page can tell the person what happened: a token it does not
// know, one already used, one past its 24 hours. They are FailedPrecondition,
// not Unauthenticated: the RPC is public, and Unauthenticated would make a
// signed-in browser's transport refresh its own session and retry.
const (
	ResetTokenRequired = "password_reset.token_required"
	ResetPasswordShort = "password_reset.password_too_short"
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
		return nil, common.TokenError(connect.CodeInvalidArgument, ResetTokenRequired)
	}
	if len(req.Msg.NewPassword) < 8 {
		return nil, common.TokenError(connect.CodeInvalidArgument, ResetPasswordShort)
	}
	hash := hashResetToken(token)
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var row model.PasswordResetToken
		if err := tx.Where("token_hash = ?", hash).First(&row).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return common.TokenError(connect.CodeFailedPrecondition, ResetTokenInvalid)
			}
			return connect.NewError(connect.CodeInternal, err)
		}
		if row.UsedAt != nil {
			return common.TokenError(connect.CodeFailedPrecondition, ResetTokenUsed)
		}
		if time.Now().After(row.ExpiresAt) {
			return common.TokenError(connect.CodeFailedPrecondition, ResetTokenExpired)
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
		return nil
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&userifacev1.RedeemPasswordResetTokenResponse{}), nil
}
