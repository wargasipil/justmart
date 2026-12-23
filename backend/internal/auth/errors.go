package auth

import (
	"strings"
	"time"

	"connectrpc.com/connect"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	userifacev1 "github.com/justmart/backend/gen/user_iface/v1"
	"google.golang.org/protobuf/proto"
)

// Typed errors are built here by hand: internal/errs imports this package (for
// the caller in its log line), so this package cannot import it. Same shape:
// the token is the Connect message, the typed message the error detail.

type tokenError string

func (t tokenError) Error() string { return string(t) }

func typed(code connect.Code, token string, detail proto.Message) *connect.Error {
	e := connect.NewError(code, tokenError(token))
	if d, err := connect.NewErrorDetail(detail); err == nil {
		e.AddDetail(d)
	}
	return e
}

// ErrNotAllowed: the caller's role may not call this RPC (the token the gate
// gives prose PermissionDenied errors).
func ErrNotAllowed(action string) *connect.Error {
	return typed(connect.CodePermissionDenied, "common.not_allowed", &errorifacev1.CommonErr{
		Error: &errorifacev1.CommonErr_NotAllowed{NotAllowed: &errorifacev1.NotAllowedErr{Action: action}},
	})
}

// Typed errors of signing in and of the session (docs/errors.md, card E5).

// ErrUnauthenticated: no valid session. reason: missing | invalid | expired |
// reused | required. The token is the one the gate gives prose
// Unauthenticated errors, so every refusal of a session reads the same.
func ErrUnauthenticated(reason string) *connect.Error {
	return typed(connect.CodeUnauthenticated, "auth.unauthenticated", &errorifacev1.CommonErr{
		Error: &errorifacev1.CommonErr_Unauthenticated{Unauthenticated: &errorifacev1.UnauthenticatedErr{Reason: reason}},
	})
}

// ErrInvalidCredentials: the email or the password is wrong (never says which).
func ErrInvalidCredentials() *connect.Error {
	return typed(connect.CodeUnauthenticated, "auth.invalid_credentials", &userifacev1.AuthServiceErr{
		Error: &userifacev1.AuthServiceErr_InvalidCredentials{InvalidCredentials: &userifacev1.InvalidCredentialsErr{}},
	})
}

// ErrAccountDisabled: the account is switched off.
func ErrAccountDisabled() *connect.Error {
	return typed(connect.CodePermissionDenied, "auth.account_disabled", &userifacev1.AuthServiceErr{
		Error: &userifacev1.AuthServiceErr_AccountDisabled{AccountDisabled: &userifacev1.AccountDisabledErr{}},
	})
}

// ErrTooManyAttempts: the email's sign-in attempts are used up for now.
func ErrTooManyAttempts(wait time.Duration) *connect.Error {
	secs := int32((wait + time.Second - 1) / time.Second)
	if secs < 1 {
		secs = 1
	}
	return typed(connect.CodeResourceExhausted, "auth.too_many_attempts", &userifacev1.AuthServiceErr{
		Error: &userifacev1.AuthServiceErr_TooManyAttempts{TooManyAttempts: &userifacev1.TooManyAttemptsErr{RetryAfterSeconds: secs}},
	})
}

// procedureName: "/pkg.Service/Method" -> "Method".
func procedureName(p string) string {
	if i := strings.LastIndex(p, "/"); i >= 0 {
		return p[i+1:]
	}
	return p
}
