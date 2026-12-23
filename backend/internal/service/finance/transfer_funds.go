package finance

import (
	"context"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// TransferFunds moves money between two active accounts: two TRANSFER entries
// (out of one, into the other) sharing a group id, each naming the other
// account. An optional bank fee is a third entry (TRANSFER_FEE) out of the
// source in the same group; reports count it as an expense. The source may go
// below zero (a warning on screen, not a refusal). A date inside the closed
// period is refused (finance.period_closed).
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
		return nil, errs.Required("finance.account_not_found", map[bool]string{true: "from_account_id", false: "to_account_id"}[from == ""])
	}
	if from == to {
		return nil, errSameAccount(s.db.WithContext(ctx), to)
	}
	if req.Msg.Amount <= 0 {
		return nil, errAmount("amount", 1)
	}
	if req.Msg.Fee < 0 {
		return nil, errs.Min("finance.fee_invalid", "fee", 0)
	}
	var out, in, fee *model.FinancialAccountEntry
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		when, err := s.postableAt(tx, req.Msg.OccurredOn)
		if err != nil {
			return err
		}
		accs, err := lockAccounts(tx, from, to)
		if err != nil {
			return err
		}
		if accs[from].Status != statusActive {
			return errArchived(accs[from])
		}
		if accs[to].Status != statusActive {
			return errArchived(accs[to])
		}
		group := uuid.NewString()
		note := req.Msg.Note
		if out, err = post(tx, accs[from], entryArgs{Kind: kindTransfer, Amount: -req.Msg.Amount, OccurredAt: when,
			Note: note, ActorID: caller.UserID, GroupID: group, CounterAccountID: to}); err != nil {
			return err
		}
		if in, err = post(tx, accs[to], entryArgs{Kind: kindTransfer, Amount: req.Msg.Amount, OccurredAt: when,
			Note: note, ActorID: caller.UserID, GroupID: group, CounterAccountID: from}); err != nil {
			return err
		}
		if req.Msg.Fee > 0 {
			fee, err = post(tx, accs[from], entryArgs{Kind: kindTransferFee, Amount: -req.Msg.Fee, OccurredAt: when,
				Note: note, ActorID: caller.UserID, GroupID: group, CounterAccountID: to})
		}
		return err
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	resp := &financeifacev1.TransferFundsResponse{
		FromEntry: entryToProto(out, nil),
		ToEntry:   entryToProto(in, nil),
	}
	if fee != nil {
		resp.FeeEntry = entryToProto(fee, nil)
	}
	return connect.NewResponse(resp), nil
}
