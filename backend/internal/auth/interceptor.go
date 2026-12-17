package auth

import (
	"context"
	"fmt"
	"strings"

	"connectrpc.com/connect"
)

// Option tunes NewInterceptor.
type Option func(*interceptorOpts)

type interceptorOpts struct {
	roleAliases map[string]string
}

// WithRoleAliases makes a token's role act as another role for the policy
// check and the Principal (the business pack's mapping: a leftover APOTEKER in
// a shop that is not a pharmacy acts as CASHIER). nil = none.
func WithRoleAliases(aliases map[string]string) Option {
	return func(o *interceptorOpts) { o.roleAliases = aliases }
}

// NewInterceptor returns a unary interceptor that enforces the per-RPC policy
// built from proto descriptors (see BuildPolicy). It is the single auth gate:
//   - Public RPCs pass through with no JWT check.
//   - All other RPCs require a valid Bearer JWT.
//   - If the policy lists AllowedRoles, the caller's role must be in that set.
//
// On success the Principal is injected into the request context for handlers
// that need row-level checks (e.g. self-vs-other on ChangePassword).
func NewInterceptor(issuer *Issuer, policy map[string]Policy, opts ...Option) connect.UnaryInterceptorFunc {
	var o interceptorOpts
	for _, opt := range opts {
		opt(&o)
	}
	return func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
			pol := policy[req.Spec().Procedure]
			if pol.Public {
				return next(ctx, req)
			}

			claims, err := parseBearer(req.Header().Get("Authorization"), issuer)
			if err != nil {
				return nil, err
			}
			role := claims.Role
			if alias, ok := o.roleAliases[role]; ok {
				role = alias
			}

			if len(pol.AllowedRoles) > 0 {
				if _, ok := pol.AllowedRoles[role]; !ok {
					return nil, connect.NewError(connect.CodePermissionDenied,
						fmt.Errorf("role %q not permitted", role))
				}
			}

			ctx = WithPrincipal(ctx, Principal{
				UserID:      claims.UserID,
				Role:        role,
				BranchID:    req.Header().Get("X-Branch-Id"),
				WarehouseID: req.Header().Get("X-Warehouse-Id"),
			})
			return next(ctx, req)
		}
	}
}

func parseBearer(header string, issuer *Issuer) (*Claims, error) {
	token := strings.TrimPrefix(header, "Bearer ")
	if token == "" || token == header {
		return nil, connect.NewError(connect.CodeUnauthenticated, fmt.Errorf("missing bearer token"))
	}
	claims, err := issuer.Parse(token)
	if err != nil {
		return nil, connect.NewError(connect.CodeUnauthenticated, fmt.Errorf("invalid token: %w", err))
	}
	return claims, nil
}
