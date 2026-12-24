package user

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"gorm.io/gorm"

	"github.com/justmart/backend/internal/model"
)

// ConsoleReset is what `justmart reset-password` prints: a one-time /reset
// token for a user, made on the server PC itself (v2.0.3).
type ConsoleReset struct {
	Token       string
	ExpiresAt   time.Time
	UserID      string
	UserName    string
	Email       string
	Reactivated bool
}

// IssueConsoleResetToken is the way back for a Pemilik who forgot the
// password and has no other Pemilik to make a reset token in the app: run
// on the server PC (whoever can run it can already read the database), it
// issues the same one-time token IssuePasswordResetToken does (same TTL,
// redeemed on the same /reset page) for the user with that email. A
// deactivated user is turned on again, since a lone owner locked out by an
// older build has no one else to do it. The token row is recorded as issued
// by the user themselves (issued_by references users) and the action is
// logged.
func IssueConsoleResetToken(ctx context.Context, db *gorm.DB, email string) (*ConsoleReset, error) {
	email = strings.TrimSpace(email)
	if email == "" {
		return nil, errors.New("email is required")
	}
	var out *ConsoleReset
	err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var u model.User
		err := tx.Where("LOWER(email) = LOWER(?)", email).First(&u).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return fmt.Errorf("no user with email %q", email)
		}
		if err != nil {
			return err
		}
		raw, hash, err := generateResetToken()
		if err != nil {
			return err
		}
		exp := time.Now().Add(passwordResetTTL)
		if err := tx.Create(&model.PasswordResetToken{
			UserID: u.ID, TokenHash: hash, IssuedBy: u.ID, ExpiresAt: exp,
		}).Error; err != nil {
			return err
		}
		reactivated := false
		if !u.Active {
			if err := tx.Model(&model.User{}).Where("id = ?", u.ID).Update("active", true).Error; err != nil {
				return err
			}
			reactivated = true
		}
		out = &ConsoleReset{Token: raw, ExpiresAt: exp, UserID: u.ID, UserName: u.Name, Email: u.Email, Reactivated: reactivated}
		return nil
	})
	if err != nil {
		return nil, err
	}
	slog.Warn("password reset token issued from the server console",
		"user_id", out.UserID, "email", out.Email, "reactivated", out.Reactivated, "expires_at", out.ExpiresAt)
	return out, nil
}
