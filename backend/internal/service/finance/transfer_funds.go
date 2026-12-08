package finance

import (
	"context"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// TransferFunds moves money between two active accounts: two TRANSFER entries
// (out of one, into the other) sharing a group id, each naming the other
// account. The source may go below zero (a warning on screen, not a refusal).
func (s *FinanceService) TransferFunds(
	ctx context.Context,
	req *connect.Request[financeifacev1.TransferFundsRequest],
) (*connect.Response[financeifacev1.TransferFundsResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	from, to := req.Msg.FromAccountId, req.Msg.ToAccountId
	if from == "" || to == "" {
		return nil, errAccountNotFound()
	}
	if from == to {
		return nil, common.TokenError(connect.CodeInvalidArgument, "finance.same_account")
	}
	if req.Msg.Amount <= 0 {
		return nil, common.TokenError(connect.CodeInvalidArgument, "finance.amount_invalid")
	}
	when, err := s.occurredAt(req.Msg.OccurredOn)
	if err != nil {
		return nil, err
	}
	var out, in *model.FinancialAccountEntry
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		accs, err := lockAccounts(tx, from, to)
		if err != nil {
			return err
		}
		if accs[from].Status != statusActive || accs[to].Status != statusActive {
			return errArchived()
		}
		group := uuid.NewString()
		note := req.Msg.Note
		if out, err = post(tx, accs[from], entryArgs{Kind: kindTransfer, Amount: -req.Msg.Amount, OccurredAt: when,
			Note: note, ActorID: caller.UserID, GroupID: group, CounterAccountID: to}); err != nil {
			return err
		}
		in, err = post(tx, accs[to], entryArgs{Kind: kindTransfer, Amount: req.Msg.Amount, OccurredAt: when,
			Note: note, ActorID: caller.UserID, GroupID: group, CounterAccountID: from})
		return err
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&financeifacev1.TransferFundsResponse{
		FromEntry: entryToProto(out, nil),
		ToEntry:   entryToProto(in, nil),
	}), nil
}
