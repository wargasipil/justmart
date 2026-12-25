// Package user implements user_iface.v1.UserService. One RPC per file; this
// file holds the struct, constructor, and user-domain constants. EnsureBootstrap
// Owner (a boot-time helper, not an RPC) lives in bootstrap.go.
package user

import (
	"time"

	"gorm.io/gorm"

	"github.com/justmart/backend/internal/auth"
)

const passwordResetTTL = 24 * time.Hour

const (
	roleOwner      = "OWNER"
	rolePharmacist = "PHARMACIST"
	roleCashier    = "CASHIER"
	roleApoteker   = "APOTEKER"
	roleWaiter     = "WAITER"
	roleKitchen    = "KITCHEN"
)

type UserService struct {
	db *gorm.DB
	// issuer cuts a user's access tokens when their sessions end (card BF2:
	// deactivated, password changed). nil in unit tests that do not need it:
	// the refresh tokens are still revoked.
	issuer *auth.Issuer
}

func NewUserService(db *gorm.DB) *UserService { return &UserService{db: db} }

// SetIssuer wires the access-token issuer (server boot; see providers.go).
func (s *UserService) SetIssuer(i *auth.Issuer) { s.issuer = i }

// cutAccess refuses userID's access tokens issued before now (no-op without
// an issuer).
func (s *UserService) cutAccess(userID string, now time.Time) {
	if s.issuer != nil {
		s.issuer.CutUser(userID, now)
	}
}
