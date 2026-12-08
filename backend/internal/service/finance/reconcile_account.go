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

// ReconcileAccount is the only way to adjust a balance: the owner counts what
// is really there, the difference posts as an ADJUSTMENT (a note saying why is
// required), and reconciled_at is stamped even when the books already matched.
func (s *FinanceService) ReconcileAccount(
	ctx context.Context,
	req *connect.Request[financeifacev1.ReconcileAccountRequest],
) (*connect.Response[financeifacev1.ReconcileAccountResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	note := strings.TrimSpace(req.Msg.Note)
	now := s.now()
	var (
		acc  *model.FinancialAccount
		e    *model.FinancialAccountEntry
		diff int64
	)
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var err error
		acc, err = lockAccount(tx, req.Msg.AccountId)
		if err != nil {
			return err
		}
		if acc.Status != statusActive {
			return errArchived()
		}
		diff = req.Msg.ActualBalance - acc.Balance
		if diff != 0 {
			if note == "" {
				return common.TokenError(connect.CodeInvalidArgument, "finance.note_required")
			}
			if e, err = post(tx, acc, entryArgs{Kind: kindAdjustment, Amount: diff, OccurredAt: now,
				Note: note, ActorID: caller.UserID}); err != nil {
				return err
			}
		}
		acc.ReconciledAt = &now
		return tx.Model(&model.FinancialAccount{}).Where("id = ?", acc.ID).
			Update("reconciled_at", now).Error
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	resp := &financeifacev1.ReconcileAccountResponse{Difference: diff, Account: s.toProto(s.db.WithContext(ctx), acc)}
	if e != nil {
		resp.Entry = entryToProto(e, nil)
	}
	return connect.NewResponse(resp), nil
}
