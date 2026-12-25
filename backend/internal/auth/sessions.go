package auth

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"gorm.io/gorm"

	"github.com/justmart/backend/internal/model"
)

// Ending a user's sessions (card BF2, v2.1.1). Up to v2.1.0 deactivating a
// user or changing their password left every signed-in device working: the
// refresh tokens stayed valid and an access token lives up to its TTL. Now:
//
//   - Deactivating a user cuts their access tokens at once (Issuer.CutUser);
//     their next refresh is refused as auth.account_disabled (Rotate already
//     checks users.active and burns the family).
//   - A password change (by the owner, by the user, or through /reset)
//     revokes every refresh family of the account with revoke_reason
//     "password_changed" (RevokeUserFamilies), except the family of the
//     device that changed its OWN password, and cuts the access tokens. A
//     revoked device's next refresh reads auth.unauthenticated with reason
//     "password_changed" (not the stolen-token alarm), and the screens send it
//     to Masuk with that message. The device that changed its own password
//     refreshes its access token silently (its family is kept).
//
// The cut-off lives in memory; RestoreUserCuts rebuilds it at boot from the
// database (inactive users, recent password_changed revocations), so a
// restart does not hand a cut access token another TTL.

// RevokePasswordChanged is refresh_tokens.revoke_reason for a family revoked
// because the account's password changed.
const RevokePasswordChanged = "password_changed"

// CutUser refuses, from now on, every access token of userID issued before t.
func (i *Issuer) CutUser(userID string, t time.Time) {
	if userID == "" {
		return
	}
	if old, ok := i.userCuts.Load(userID); ok && old.(int64) >= t.Unix() {
		return
	}
	i.userCuts.Store(userID, t.Unix())
}

// userCutAt is userID's cut-off (unix seconds), 0 when none.
func (i *Issuer) userCutAt(userID string) int64 {
	if v, ok := i.userCuts.Load(userID); ok {
		return v.(int64)
	}
	return 0
}

// FamilyOfToken is the refresh family a raw refresh token of userID belongs
// to, "" when the token is unknown, someone else's or empty.
func FamilyOfToken(db *gorm.DB, userID, raw string) (string, error) {
	if raw == "" {
		return "", nil
	}
	var row model.RefreshToken
	err := db.Select("family_id", "user_id").Where("token_hash = ?", hashToken(raw)).Limit(1).Find(&row).Error
	if err != nil {
		return "", err
	}
	if row.UserID != userID {
		return "", nil
	}
	return row.FamilyID, nil
}

// RevokeUserFamilies revokes every live refresh family of userID except
// keepFamily ("" = all), marking why. Returns how many families it revoked.
func RevokeUserFamilies(db *gorm.DB, userID, keepFamily, reason string, now time.Time) (int, error) {
	q := db.Model(&model.RefreshToken{}).
		Where("user_id = ? AND revoked_at IS NULL AND expires_at > ?", userID, now)
	if keepFamily != "" {
		q = q.Where("family_id <> ?", keepFamily)
	}
	families := []string{}
	if err := q.Session(&gorm.Session{}).Distinct().Pluck("family_id", &families).Error; err != nil {
		return 0, err
	}
	if len(families) == 0 {
		return 0, nil
	}
	if err := db.Model(&model.RefreshToken{}).
		Where("family_id IN ? AND revoked_at IS NULL", families).
		Updates(map[string]any{"revoked_at": now, "revoke_reason": reason}).Error; err != nil {
		return 0, err
	}
	return len(families), nil
}

// RestoreUserCuts rebuilds the per-user cut-offs at boot: every inactive
// user is cut at now, and every user whose sessions were revoked for a
// password change within the access-token TTL is cut at that moment.
func RestoreUserCuts(ctx context.Context, db *gorm.DB, issuer *Issuer) error {
	now := time.Now()
	var inactive []string
	if err := db.WithContext(ctx).Model(&model.User{}).Where("active = ?", false).Pluck("id", &inactive).Error; err != nil {
		return fmt.Errorf("inactive users: %w", err)
	}
	for _, id := range inactive {
		issuer.CutUser(id, now)
	}
	var rows []model.RefreshToken
	if err := db.WithContext(ctx).Select("user_id", "revoked_at").
		Where("revoke_reason = ? AND revoked_at > ?", RevokePasswordChanged, now.Add(-issuer.TTL-time.Minute)).
		Find(&rows).Error; err != nil {
		return fmt.Errorf("revoked sessions: %w", err)
	}
	for _, r := range rows {
		if r.RevokedAt != nil {
			issuer.CutUser(r.UserID, *r.RevokedAt)
		}
	}
	if len(inactive) > 0 || len(rows) > 0 {
		slog.Info("restored session cut-offs", "inactive_users", len(inactive), "revoked_tokens", len(rows))
	}
	return nil
}
