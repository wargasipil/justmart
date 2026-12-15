package finance

import (
	"context"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// CloseBooks (Tutup buku) closes every day up to and including
// closed_through: from then on no money dated there can be posted by hand
// (finance.period_closed), and event-fed money dated there books on the
// first open day. It only moves forward (finance.books_already_closed for a
// date on or before the current one; that is ReopenBooks) and never reaches
// today (finance.close_date_invalid): the shop is still trading today.
func (s *FinanceService) CloseBooks(
	ctx context.Context,
	req *connect.Request[financeifacev1.CloseBooksRequest],
) (*connect.Response[financeifacev1.CloseBooksResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	to := strings.TrimSpace(req.Msg.ClosedThrough)
	d, err := parseClosedThrough(to)
	if err != nil {
		return nil, err
	}
	now := s.now().In(time.Local)
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.Local)
	if !d.Before(today) {
		return nil, common.TokenError(connect.CodeInvalidArgument, "finance.close_date_invalid")
	}
	var row *model.FinanceBookClosing
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		b, err := lockBooks(tx)
		if err != nil {
			return err
		}
		if b.ClosedThrough != "" && to <= b.ClosedThrough {
			return common.TokenError(connect.CodeFailedPrecondition, "finance.books_already_closed")
		}
		row, err = s.moveBooks(tx, b, to, false, "", caller.UserID)
		return err
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&financeifacev1.CloseBooksResponse{Closing: closingToProto(row)}), nil
}
