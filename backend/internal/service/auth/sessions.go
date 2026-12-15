package auth

import (
	"context"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	userifacev1 "github.com/justmart/backend/gen/user_iface/v1"
	coreauth "github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
)

// A session is a live refresh-token family: rotation revokes the parent and
// mints an unrevoked child, so a family that is still signed in has exactly
// one token that is neither revoked nor expired.

// liveFamilies returns the caller's signed-in families.
func (s *AuthService) liveFamilies(ctx context.Context, userID string) ([]string, error) {
	var families []string
	err := s.db.WithContext(ctx).Model(&model.RefreshToken{}).
		Where("user_id = ? AND revoked_at IS NULL AND expires_at > ?", userID, time.Now()).
		Distinct().Pluck("family_id", &families).Error
	return families, err
}

// familyOf returns the family of the caller's presented refresh token, or ""
// when the token is unknown or belongs to someone else.
func (s *AuthService) familyOf(ctx context.Context, userID, raw string) (string, error) {
	if raw == "" {
		return "", nil
	}
	var rows []model.RefreshToken
	if err := s.db.WithContext(ctx).
		Where("token_hash = ? AND user_id = ?", coreauth.HashRefreshToken(raw), userID).
		Limit(1).Find(&rows).Error; err != nil {
		return "", err
	}
	if len(rows) == 0 {
		return "", nil
	}
	return rows[0].FamilyID, nil
}

// GetMySessions counts the caller's signed-in devices (Profil ▸ Keamanan).
func (s *AuthService) GetMySessions(
	ctx context.Context,
	req *connect.Request[userifacev1.GetMySessionsRequest],
) (*connect.Response[userifacev1.GetMySessionsResponse], error) {
	p, err := coreauth.MustPrincipal(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeUnauthenticated, err)
	}
	families, err := s.liveFamilies(ctx, p.UserID)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	mine, err := s.familyOf(ctx, p.UserID, req.Msg.RefreshToken)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	current := false
	for _, f := range families {
		if f == mine {
			current = true
		}
	}
	return connect.NewResponse(&userifacev1.GetMySessionsResponse{
		Count:   int32(len(families)),
		Current: current,
	}), nil
}

// LogoutOtherSessions signs the caller out everywhere but this device: every
// live family except the presented token's is revoked. An unknown token keeps
// nothing, so it signs out every session (this one re-prompts on its next
// refresh).
func (s *AuthService) LogoutOtherSessions(
	ctx context.Context,
	req *connect.Request[userifacev1.LogoutOtherSessionsRequest],
) (*connect.Response[userifacev1.LogoutOtherSessionsResponse], error) {
	p, err := coreauth.MustPrincipal(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeUnauthenticated, err)
	}
	mine, err := s.familyOf(ctx, p.UserID, req.Msg.RefreshToken)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	q := s.db.WithContext(ctx).Model(&model.RefreshToken{}).
		Where("user_id = ? AND revoked_at IS NULL AND expires_at > ?", p.UserID, time.Now())
	if mine != "" {
		q = q.Where("family_id <> ?", mine)
	}
	families := []string{}
	if err := q.Session(&gorm.Session{}).Distinct().Pluck("family_id", &families).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if len(families) > 0 {
		if err := s.db.WithContext(ctx).Model(&model.RefreshToken{}).
			Where("family_id IN ? AND revoked_at IS NULL", families).
			Update("revoked_at", time.Now()).Error; err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
	}
	return connect.NewResponse(&userifacev1.LogoutOtherSessionsResponse{Revoked: int32(len(families))}), nil
}
