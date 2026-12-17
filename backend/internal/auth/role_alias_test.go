package auth_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"google.golang.org/protobuf/types/known/emptypb"

	"github.com/justmart/backend/internal/auth"
)

// A role alias (the business pack's: a leftover APOTEKER outside a pharmacy)
// is the role the policy checks and the handler sees. Without the alias the
// stored role is used as is.
// acceptance: PACK-5
func TestInterceptor_RoleAliases(t *testing.T) {
	t.Parallel()
	issuer := &auth.Issuer{Secret: []byte("test-secret-0123456789"), TTL: time.Hour}
	const cashierOnly = "/test.v1.T/CashierOnly"
	const apotekerOnly = "/test.v1.T/ApotekerOnly"
	policy := map[string]auth.Policy{
		cashierOnly:  {AllowedRoles: map[string]struct{}{"CASHIER": {}}},
		apotekerOnly: {AllowedRoles: map[string]struct{}{"APOTEKER": {}}},
	}

	serve := func(opts ...auth.Option) string {
		mux := http.NewServeMux()
		ic := connect.WithInterceptors(auth.NewInterceptor(issuer, policy, opts...))
		for _, proc := range []string{cashierOnly, apotekerOnly} {
			mux.Handle(proc, connect.NewUnaryHandler(proc,
				func(ctx context.Context, _ *connect.Request[emptypb.Empty]) (*connect.Response[emptypb.Empty], error) {
					p, _ := auth.PrincipalFromContext(ctx)
					res := connect.NewResponse(&emptypb.Empty{})
					res.Header().Set("X-Role", p.Role)
					return res, nil
				}, ic))
		}
		srv := httptest.NewServer(mux)
		t.Cleanup(srv.Close)
		return srv.URL
	}
	tok, _, err := issuer.Issue("u1", "APOTEKER")
	require.NoError(t, err)
	call := func(base, proc string) (string, error) {
		c := connect.NewClient[emptypb.Empty, emptypb.Empty](http.DefaultClient, base+proc)
		req := connect.NewRequest(&emptypb.Empty{})
		req.Header().Set("Authorization", "Bearer "+tok)
		res, err := c.CallUnary(context.Background(), req)
		if err != nil {
			return "", err
		}
		return res.Header().Get("X-Role"), nil
	}

	// Retail: the Apoteker acts as a Kasir.
	retail := serve(auth.WithRoleAliases(map[string]string{"APOTEKER": "CASHIER"}))
	role, err := call(retail, cashierOnly)
	require.NoError(t, err)
	require.Equal(t, "CASHIER", role)
	_, err = call(retail, apotekerOnly)
	require.Equal(t, connect.CodePermissionDenied, connect.CodeOf(err))

	// Pharmacy: no alias, the Apoteker is himself.
	pharmacy := serve(auth.WithRoleAliases(nil))
	role, err = call(pharmacy, apotekerOnly)
	require.NoError(t, err)
	require.Equal(t, "APOTEKER", role)
	_, err = call(pharmacy, cashierOnly)
	require.Equal(t, connect.CodePermissionDenied, connect.CodeOf(err))
}
