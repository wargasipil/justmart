package errs

import (
	"context"
	"crypto/rand"
	"errors"
	"log/slog"

	"connectrpc.com/connect"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	"github.com/justmart/backend/internal/auth"
)

// Interceptor is the "no verbose errors" gate. Every error a handler (or an
// inner interceptor) returns leaves the server as one of:
//
//   - a typed error (one with a detail): unchanged;
//   - a legacy token error ("supplier.code_taken", not yet migrated to typed
//     errors, cards E2..E5): unchanged, it carries no Go text;
//   - NotFound / PermissionDenied prose: the shared typed form
//     (CommonErr.not_found / not_allowed, tokens common.not_found /
//     common.not_allowed), the prose logged;
//   - anything else (Internal / Unknown, a plain Go error, raw database text,
//     English prose under any other code): token internal.error +
//     CommonErr.internal{reference}. The original error is logged with that
//     reference, the procedure and the user id.
//
// The Connect CODE is kept except Unknown (-> Internal): clients branch on it
// (Unauthenticated starts the token refresh, Login reads InvalidArgument /
// ResourceExhausted), and a code carries no server text.
//
// It is mounted twice (internal/server providers.go): outermost, so the auth
// interceptor's own errors are covered too, and right inside the auth
// interceptor, where the caller is known and goes into the log line. Both are
// idempotent: the inner one's output already carries a detail.
type Interceptor struct{}

// NewInterceptor returns the error gate.
func NewInterceptor() *Interceptor { return &Interceptor{} }

func (i *Interceptor) WrapUnary(next connect.UnaryFunc) connect.UnaryFunc {
	return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
		res, err := next(ctx, req)
		if err != nil {
			return nil, Sanitize(ctx, req.Spec().Procedure, err)
		}
		return res, nil
	}
}

func (i *Interceptor) WrapStreamingClient(next connect.StreamingClientFunc) connect.StreamingClientFunc {
	return next
}

func (i *Interceptor) WrapStreamingHandler(next connect.StreamingHandlerFunc) connect.StreamingHandlerFunc {
	return func(ctx context.Context, conn connect.StreamingHandlerConn) error {
		if err := next(ctx, conn); err != nil {
			return Sanitize(ctx, conn.Spec().Procedure, err)
		}
		return nil
	}
}

// Sanitize applies the gate's rules to one error (see Interceptor).
func Sanitize(ctx context.Context, procedure string, err error) error {
	if err == nil {
		return nil
	}
	var ce *connect.Error
	if !errors.As(err, &ce) {
		return hide(ctx, procedure, connect.CodeInternal, err)
	}
	if len(ce.Details()) > 0 {
		return err
	}
	code := ce.Code()
	if code == connect.CodeUnknown {
		return hide(ctx, procedure, connect.CodeInternal, err)
	}
	if IsToken(ce.Message()) {
		return err
	}
	switch code {
	case connect.CodeNotFound:
		log(ctx, slog.LevelInfo, "request refused: not found", procedure, "", err)
		return Common(connect.CodeNotFound, TokenNotFound, &errorifacev1.CommonErr{Error: &errorifacev1.CommonErr_NotFound{NotFound: &errorifacev1.NotFoundErr{}}})
	case connect.CodePermissionDenied:
		log(ctx, slog.LevelInfo, "request refused: not allowed", procedure, "", err)
		return NotAllowed(TokenNotAllowed, "")
	case connect.CodeUnauthenticated:
		// Every expired access token lands here once before the client
		// refreshes it: not worth an error line, and never worth the text.
		log(ctx, slog.LevelDebug, "request refused: unauthenticated", procedure, "", err)
		return Common(code, "auth.unauthenticated", nil)
	case connect.CodeCanceled, connect.CodeDeadlineExceeded:
		return hideAt(ctx, slog.LevelInfo, procedure, code, err)
	}
	return hide(ctx, procedure, code, err)
}

func hide(ctx context.Context, procedure string, code connect.Code, err error) error {
	level := slog.LevelWarn
	if code == connect.CodeInternal {
		level = slog.LevelError
	}
	return hideAt(ctx, level, procedure, code, err)
}

func hideAt(ctx context.Context, level slog.Level, procedure string, code connect.Code, err error) error {
	ref := NewReference()
	log(ctx, level, "request failed (hidden from the client)", procedure, ref, err)
	return Internal(code, ref)
}

func log(ctx context.Context, level slog.Level, msg, procedure, ref string, err error) {
	attrs := []any{"procedure", procedure, "error", err.Error()}
	if ref != "" {
		attrs = append(attrs, "reference", ref)
	}
	if p, ok := auth.PrincipalFromContext(ctx); ok {
		attrs = append(attrs, "user_id", p.UserID)
	}
	slog.Log(ctx, level, msg, attrs...)
}

// referenceAlphabet leaves out the look-alikes (0/O, 1/I) so a reference read
// out over the phone is unambiguous.
const referenceAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

// NewReference returns a short random code ("A1B2C3"-like, 6 characters)
// that ties what the user sees to the server's log line.
func NewReference() string {
	var b [6]byte
	_, _ = rand.Read(b[:])
	for i := range b {
		b[i] = referenceAlphabet[int(b[i])%len(referenceAlphabet)]
	}
	return string(b[:])
}
