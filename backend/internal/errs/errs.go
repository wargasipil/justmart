// Package errs builds Justmart's typed errors (docs/errors.md).
//
// A refusal the user should understand is a Connect error whose message is a
// STABLE token ("product.sku_taken", what the old screens at /lama map) and
// whose ERROR DETAIL is a typed proto message carrying the data the new
// screens format in the user's language: error_iface.v1.CommonErr for the
// errors every service has, or the service's own <Service>Err for its special
// cases. Everything else (a Go or database error, English prose) is hidden by
// the Interceptor, which replaces it with InternalErr{reference} and logs the
// original.
//
// It replaced common.TokenError, deleted in card E5 once every service was
// migrated (guard_test.go refuses legacy token and prose errors).
package errs

import (
	"errors"
	"regexp"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
)

// TokenInternal is the message of every hidden error.
const TokenInternal = "internal.error"

// Tokens the interceptor gives prose it replaces with a typed form.
const (
	TokenNotFound   = "common.not_found"
	TokenNotAllowed = "common.not_allowed"
)

var tokenRe = regexp.MustCompile(`^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$`)

// IsToken reports whether s is a stable machine token ("product.sku_taken").
func IsToken(s string) bool { return tokenRe.MatchString(s) }

// New returns a typed error: code + token as the Connect message + detail (a
// wrapper message: *errorifacev1.CommonErr or a service's <Service>Err).
func New(code connect.Code, token string, detail proto.Message) *connect.Error {
	e := connect.NewError(code, errors.New(token))
	if detail != nil {
		if d, err := connect.NewErrorDetail(detail); err == nil {
			e.AddDetail(d)
		}
	}
	return e
}

// Common returns a typed error carrying one CommonErr case.
func Common(code connect.Code, token string, c *errorifacev1.CommonErr) *connect.Error {
	return New(code, token, c)
}

// NotFound: the record the request names is not there.
func NotFound(token, entity, id, name string) *connect.Error {
	return Common(connect.CodeNotFound, token, &errorifacev1.CommonErr{Error: &errorifacev1.CommonErr_NotFound{
		NotFound: &errorifacev1.NotFoundErr{Entity: entity, Id: id, Name: name},
	}})
}

// Taken: a unique value is already used by another record.
func Taken(token, entity, field, value, otherID, otherName string) *connect.Error {
	return Common(connect.CodeAlreadyExists, token, &errorifacev1.CommonErr{Error: &errorifacev1.CommonErr_Taken{
		Taken: &errorifacev1.TakenErr{Entity: entity, Field: field, Value: value, OtherId: otherID, OtherName: otherName},
	}})
}

// Invalid: one request field breaks a rule (InvalidArgument).
func Invalid(token string, f *errorifacev1.InvalidFieldErr) *connect.Error {
	return Common(connect.CodeInvalidArgument, token, &errorifacev1.CommonErr{Error: &errorifacev1.CommonErr_InvalidField{InvalidField: f}})
}

// Required: a required request field is empty.
func Required(token, field string) *connect.Error {
	return Invalid(token, &errorifacev1.InvalidFieldErr{Field: field, Rule: "required"})
}

// Min: a number below its minimum.
func Min(token, field string, min int64) *connect.Error {
	return Invalid(token, &errorifacev1.InvalidFieldErr{Field: field, Rule: "min", Min: min})
}

// Archived: the record exists but is archived (FailedPrecondition).
func Archived(token, entity, id, name string) *connect.Error {
	return Common(connect.CodeFailedPrecondition, token, &errorifacev1.CommonErr{Error: &errorifacev1.CommonErr_Archived{
		Archived: &errorifacev1.ArchivedErr{Entity: entity, Id: id, Name: name},
	}})
}

// NotAllowed: the caller may not do this (PermissionDenied).
func NotAllowed(token, action string) *connect.Error {
	return Common(connect.CodePermissionDenied, token, &errorifacev1.CommonErr{Error: &errorifacev1.CommonErr_NotAllowed{
		NotAllowed: &errorifacev1.NotAllowedErr{Action: action},
	}})
}

// InsufficientStock: less stock than the request needs (FailedPrecondition).
func InsufficientStock(token string, s *errorifacev1.InsufficientStockErr) *connect.Error {
	return Common(connect.CodeFailedPrecondition, token, &errorifacev1.CommonErr{Error: &errorifacev1.CommonErr_InsufficientStock{InsufficientStock: s}})
}

// LotInsufficientStock: one lot holds less in a warehouse than the request
// takes out of it (FailedPrecondition; card E3).
func LotInsufficientStock(token string, s *errorifacev1.LotInsufficientStockErr) *connect.Error {
	return Common(connect.CodeFailedPrecondition, token, &errorifacev1.CommonErr{Error: &errorifacev1.CommonErr_LotInsufficientStock{LotInsufficientStock: s}})
}

// Internal: the hidden form of an error the user cannot fix; reference is
// what the server logged the original under.
func Internal(code connect.Code, reference string) *connect.Error {
	return Common(code, TokenInternal, &errorifacev1.CommonErr{Error: &errorifacev1.CommonErr_Internal{
		Internal: &errorifacev1.InternalErr{Reference: reference},
	}})
}

// Detail returns the first error detail of type M carried by err.
func Detail[M proto.Message](err error) (M, bool) {
	var zero M
	var ce *connect.Error
	if !errors.As(err, &ce) {
		return zero, false
	}
	for _, d := range ce.Details() {
		v, derr := d.Value()
		if derr != nil {
			continue
		}
		if m, ok := v.(M); ok {
			return m, true
		}
	}
	return zero, false
}

// CommonOf returns the CommonErr carried by err, or nil.
func CommonOf(err error) *errorifacev1.CommonErr {
	c, _ := Detail[*errorifacev1.CommonErr](err)
	return c
}

// Token returns the Connect message of err ("" for a non-Connect error).
func Token(err error) string {
	var ce *connect.Error
	if errors.As(err, &ce) {
		return ce.Message()
	}
	return ""
}

// HasDetail reports whether err is a Connect error with at least one detail,
// i.e. one of ours.
func HasDetail(err error) bool {
	var ce *connect.Error
	return errors.As(err, &ce) && len(ce.Details()) > 0
}
