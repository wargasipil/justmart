package auth

import (
	"errors"
	"sync"
	"sync/atomic"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

type Claims struct {
	UserID string `json:"sub"`
	Role   string `json:"role"`
	jwt.RegisteredClaims
}

type Issuer struct {
	Secret []byte
	TTL    time.Duration
	// notBefore (unix seconds): access tokens issued before it are refused.
	// Set after a restore from backup, which signs every session out.
	notBefore atomic.Int64
	// userCuts (userID -> unix seconds): that user's access tokens issued
	// before it are refused (deactivated, or the password changed; card BF2,
	// sessions.go).
	userCuts sync.Map
}

// ErrTokenRevoked: the token predates the last sign-out of every session.
var ErrTokenRevoked = errors.New("token issued before the last sign-out of all sessions")

// SetNotBefore refuses every access token issued before t from now on.
func (i *Issuer) SetNotBefore(t time.Time) { i.notBefore.Store(t.Unix()) }

// NotBefore returns the current cut-off (zero time when none).
func (i *Issuer) NotBefore() time.Time {
	if v := i.notBefore.Load(); v > 0 {
		return time.Unix(v, 0)
	}
	return time.Time{}
}

func (i *Issuer) Issue(userID, role string) (string, time.Time, error) {
	exp := time.Now().Add(i.TTL)
	c := Claims{
		UserID: userID,
		Role:   role,
		RegisteredClaims: jwt.RegisteredClaims{
			ExpiresAt: jwt.NewNumericDate(exp),
			IssuedAt:  jwt.NewNumericDate(time.Now()),
		},
	}
	tok := jwt.NewWithClaims(jwt.SigningMethodHS256, c)
	s, err := tok.SignedString(i.Secret)
	return s, exp, err
}

func (i *Issuer) Parse(token string) (*Claims, error) {
	var c Claims
	_, err := jwt.ParseWithClaims(token, &c, func(t *jwt.Token) (any, error) {
		if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, jwt.ErrTokenSignatureInvalid
		}
		return i.Secret, nil
	})
	if err != nil {
		return nil, err
	}
	if nb := i.notBefore.Load(); nb > 0 && (c.IssuedAt == nil || c.IssuedAt.Unix() < nb) {
		return nil, ErrTokenRevoked
	}
	if cut := i.userCutAt(c.UserID); cut > 0 && (c.IssuedAt == nil || c.IssuedAt.Unix() < cut) {
		return nil, ErrTokenRevoked
	}
	return &c, nil
}
