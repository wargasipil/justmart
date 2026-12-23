package errs_test

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"google.golang.org/protobuf/types/known/emptypb"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/errs"
)

// logMu serialises the tests that swap the default slog logger.
var logMu sync.Mutex

func captureLog(t *testing.T) *bytes.Buffer {
	t.Helper()
	logMu.Lock()
	var buf bytes.Buffer
	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&buf, &slog.HandlerOptions{Level: slog.LevelDebug})))
	t.Cleanup(func() {
		slog.SetDefault(prev)
		logMu.Unlock()
	})
	return &buf
}

const proc = "/inventory_iface.v1.ProductService/CreateProduct"

// A Go / database error never leaves the server as text: it becomes
// internal.error + InternalErr{reference}, and the log line has the original,
// the same reference, the procedure and the caller.
// acceptance: ERR-1
func TestSanitize_HidesGoErrorBehindAReference(t *testing.T) {
	buf := captureLog(t)
	ctx := auth.WithPrincipal(context.Background(), auth.Principal{UserID: "user-42"})
	raw := errors.New(`pq: duplicate key value violates unique constraint "products_sku_key"`)

	for _, in := range []error{
		raw,
		connect.NewError(connect.CodeInternal, raw),
		connect.NewError(connect.CodeUnknown, raw),
	} {
		out := errs.Sanitize(ctx, proc, in)
		require.Equal(t, connect.CodeInternal, connect.CodeOf(out))
		require.Equal(t, errs.TokenInternal, errs.Token(out))
		require.NotContains(t, out.Error(), "duplicate key")
		c := errs.CommonOf(out)
		require.NotNil(t, c)
		ref := c.GetInternal().GetReference()
		require.Len(t, ref, 6)
		line := lineWith(t, buf.String(), ref)
		require.Contains(t, line, "duplicate key value violates")
		require.Contains(t, line, proc)
		require.Contains(t, line, "user-42")
	}

	// English prose under any other code: same hiding, but the code stays
	// (clients branch on it: InvalidArgument / Aborted ...).
	out := errs.Sanitize(ctx, proc, connect.NewError(connect.CodeInvalidArgument, errors.New("unit \"box\" factor must be > 1")))
	require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(out))
	require.Equal(t, errs.TokenInternal, errs.Token(out))
	require.NotEmpty(t, errs.CommonOf(out).GetInternal().GetReference())
	require.NotContains(t, out.Error(), "factor")
}

// NotFound / PermissionDenied prose becomes the shared typed form; a legacy
// token (not yet migrated) and a typed error pass unchanged.
// acceptance: ERR-2
func TestSanitize_TypedFormsAndPassThrough(t *testing.T) {
	captureLog(t)
	ctx := context.Background()

	nf := errs.Sanitize(ctx, proc, connect.NewError(connect.CodeNotFound, errors.New("purchase order 123 not found")))
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(nf))
	require.Equal(t, errs.TokenNotFound, errs.Token(nf))
	require.NotNil(t, errs.CommonOf(nf).GetNotFound())
	require.NotContains(t, nf.Error(), "purchase order")

	pd := errs.Sanitize(ctx, proc, connect.NewError(connect.CodePermissionDenied, errors.New(`role "CASHIER" not permitted`)))
	require.Equal(t, connect.CodePermissionDenied, connect.CodeOf(pd))
	require.Equal(t, errs.TokenNotAllowed, errs.Token(pd))
	require.NotNil(t, errs.CommonOf(pd).GetNotAllowed())

	un := errs.Sanitize(ctx, proc, connect.NewError(connect.CodeUnauthenticated, errors.New("invalid token: token is expired")))
	require.Equal(t, connect.CodeUnauthenticated, connect.CodeOf(un))
	require.NotContains(t, un.Error(), "expired")

	legacy := connect.NewError(connect.CodeAlreadyExists, errors.New("supplier.code_taken"))
	require.Same(t, legacy, errs.Sanitize(ctx, proc, legacy))

	typed := errs.Taken("supplier.code_taken", "supplier", "code", "S-1", "id-1", "PT Maju")
	require.Same(t, typed, errs.Sanitize(ctx, proc, typed))

	require.NoError(t, errs.Sanitize(ctx, proc, nil))
}

// Over the wire: the typed detail survives the trip, the Connect message stays
// the stable token (what the old screens at /lama read), and the interceptor
// hides a handler's raw error.
// acceptance: ERR-3
func TestInterceptor_OverTheWire(t *testing.T) {
	captureLog(t)
	mux := http.NewServeMux()
	mux.Handle("/t.v1.T/Taken", connect.NewUnaryHandler("/t.v1.T/Taken",
		func(context.Context, *connect.Request[emptypb.Empty]) (*connect.Response[emptypb.Empty], error) {
			return nil, errs.New(connect.CodeAlreadyExists, "product.sku_taken", &inventoryifacev1.ProductServiceErr{
				Error: &inventoryifacev1.ProductServiceErr_SkuTaken{SkuTaken: &inventoryifacev1.SkuTakenErr{
					Sku: "PCT-500", ProductId: "p-1", ProductName: "Paracetamol 500",
				}},
			})
		}, connect.WithInterceptors(errs.NewInterceptor())))
	mux.Handle("/t.v1.T/Boom", connect.NewUnaryHandler("/t.v1.T/Boom",
		func(context.Context, *connect.Request[emptypb.Empty]) (*connect.Response[emptypb.Empty], error) {
			return nil, errors.New("sql: database is locked")
		}, connect.WithInterceptors(errs.NewInterceptor())))
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	taken := connect.NewClient[emptypb.Empty, emptypb.Empty](srv.Client(), srv.URL+"/t.v1.T/Taken")
	_, err := taken.CallUnary(context.Background(), connect.NewRequest(&emptypb.Empty{}))
	require.Equal(t, connect.CodeAlreadyExists, connect.CodeOf(err))
	require.Equal(t, "product.sku_taken", errs.Token(err))
	pe, ok := errs.Detail[*inventoryifacev1.ProductServiceErr](err)
	require.True(t, ok)
	require.Equal(t, "Paracetamol 500", pe.GetSkuTaken().GetProductName())

	boom := connect.NewClient[emptypb.Empty, emptypb.Empty](srv.Client(), srv.URL+"/t.v1.T/Boom")
	_, err = boom.CallUnary(context.Background(), connect.NewRequest(&emptypb.Empty{}))
	require.Equal(t, connect.CodeInternal, connect.CodeOf(err))
	require.Equal(t, errs.TokenInternal, errs.Token(err))
	require.NotContains(t, err.Error(), "locked")
	c, ok := errs.Detail[*errorifacev1.CommonErr](err)
	require.True(t, ok)
	require.Len(t, c.GetInternal().GetReference(), 6)
}

func lineWith(t *testing.T, log, needle string) string {
	t.Helper()
	for _, l := range strings.Split(log, "\n") {
		if strings.Contains(l, needle) {
			return l
		}
	}
	t.Fatalf("no log line with %q in:\n%s", needle, log)
	return ""
}
