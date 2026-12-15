package finance

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// RecordCapital is the owner's own money: put into the business (IN, +) or
// taken out of it (OUT, -, prive). Active accounts only.
func (s *FinanceService) RecordCapital(
	ctx context.Context,
	req *connect.Request[financeifacev1.RecordCapitalRequest],
) (*connect.Response[financeifacev1.RecordCapitalResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	if req.Msg.Amount <= 0 {
		return nil, common.TokenError(connect.CodeInvalidArgument, "finance.amount_invalid")
	}
	var amount int64
	switch req.Msg.Direction {
	case financeifacev1.CapitalDirection_CAPITAL_DIRECTION_IN:
		amount = req.Msg.Amount
	case financeifacev1.CapitalDirection_CAPITAL_DIRECTION_OUT:
		amount = -req.Msg.Amount
	default:
		return nil, common.TokenError(connect.CodeInvalidArgument, "finance.direction_required")
	}
	var e *model.FinancialAccountEntry
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		when, err := s.postableAt(tx, req.Msg.OccurredOn)
		if err != nil {
			return err
		}
		acc, err := lockAccount(tx, req.Msg.AccountId)
		if err != nil {
			return err
		}
		if acc.Status != statusActive {
			return errArchived()
		}
		e, err = post(tx, acc, entryArgs{Kind: kindCapital, Amount: amount, OccurredAt: when,
			Note: req.Msg.Note, ActorID: caller.UserID})
		return err
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&financeifacev1.RecordCapitalResponse{Entry: entryToProto(e, nil)}), nil
}
