package finance

import (
	"context"
	"strings"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// ReopenBooks moves closed_through back to an earlier date, or clears it
// (empty), so the reopened days take hand postings again. A reason is
// required (finance.reason_required) and the action is logged. Reopening when
// nothing is closed is finance.books_not_closed; a date on or after the
// current one is finance.close_date_invalid.
func (s *FinanceService) ReopenBooks(
	ctx context.Context,
	req *connect.Request[financeifacev1.ReopenBooksRequest],
) (*connect.Response[financeifacev1.ReopenBooksResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	reason := strings.TrimSpace(req.Msg.Reason)
	if reason == "" {
		return nil, common.TokenError(connect.CodeInvalidArgument, "finance.reason_required")
	}
	to := strings.TrimSpace(req.Msg.ClosedThrough)
	if to != "" {
		if _, err := parseClosedThrough(to); err != nil {
			return nil, err
		}
	}
	var row *model.FinanceBookClosing
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		b, err := lockBooks(tx)
		if err != nil {
			return err
		}
		if b.ClosedThrough == "" {
			return common.TokenError(connect.CodeFailedPrecondition, "finance.books_not_closed")
		}
		if to >= b.ClosedThrough {
			return common.TokenError(connect.CodeInvalidArgument, "finance.close_date_invalid")
		}
		row, err = s.moveBooks(tx, b, to, true, reason, caller.UserID)
		return err
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&financeifacev1.ReopenBooksResponse{Closing: closingToProto(row)}), nil
}
