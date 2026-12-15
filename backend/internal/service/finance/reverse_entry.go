package finance

import (
	"context"
	"errors"
	"strings"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// reversibleKinds are the hand-posted kinds "Batalkan transaksi" may undo.
// Opening balances and reconcile adjustments are corrected by a new
// reconcile; sales, refunds and supplier payments by their own documents.
var reversibleKinds = map[string]bool{
	kindIncome: true, kindExpense: true, kindCapital: true, kindTransfer: true, kindTransferFee: true,
}

// ReverseEntry ("Batalkan transaksi") undoes a hand-posted entry without
// touching it: a new entry of the same kind, the opposite amount, the same
// category / counterparty / counter account, and reversal_of naming it. A
// transfer is undone whole (both legs and the fee), given any one of its
// entries. Both stay on the statement; an entry is undone at most once (the
// partial unique index on reversal_of backs the check up), and a reversal
// itself cannot be reversed.
func (s *FinanceService) ReverseEntry(
	ctx context.Context,
	req *connect.Request[financeifacev1.ReverseEntryRequest],
) (*connect.Response[financeifacev1.ReverseEntryResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	note := strings.TrimSpace(req.Msg.Note)
	if note == "" {
		return nil, common.TokenError(connect.CodeInvalidArgument, "finance.note_required")
	}
	var out []*financeifacev1.AccountEntry
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		when, err := s.postableAt(tx, req.Msg.OccurredOn)
		if err != nil {
			return err
		}
		var target model.FinancialAccountEntry
		if err := tx.Where("id = ?", req.Msg.EntryId).First(&target).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return common.TokenError(connect.CodeNotFound, "finance.entry_not_found")
			}
			return connect.NewError(connect.CodeInternal, err)
		}
		if target.ReversalOf != nil || !reversibleKinds[target.Kind] {
			return common.TokenError(connect.CodeFailedPrecondition, "finance.entry_not_reversible")
		}
		originals := []model.FinancialAccountEntry{target}
		if (target.Kind == kindTransfer || target.Kind == kindTransferFee) && target.GroupID != nil {
			originals = nil
			if err := tx.Where("group_id = ? AND reversal_of IS NULL", *target.GroupID).
				Order("seq").Order("id").Find(&originals).Error; err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
		}
		ids := make([]string, len(originals))
		accIDs := make([]string, len(originals))
		for i, o := range originals {
			ids[i], accIDs[i] = o.ID, o.AccountID
		}
		var done int64
		if err := tx.Model(&model.FinancialAccountEntry{}).Where("reversal_of IN ?", ids).Count(&done).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if done > 0 {
			return common.TokenError(connect.CodeFailedPrecondition, "finance.entry_already_reversed")
		}
		accs, err := lockAccounts(tx, accIDs...)
		if err != nil {
			return err
		}
		for _, a := range accs {
			if a.Status != statusActive {
				return errArchived()
			}
		}
		group := ""
		if len(originals) > 1 {
			group = uuid.NewString()
		}
		posted := make([]*model.FinancialAccountEntry, 0, len(originals))
		for _, o := range originals {
			e, err := post(tx, accs[o.AccountID], entryArgs{
				Kind: o.Kind, Amount: -o.Amount, OccurredAt: when, Note: note, ActorID: caller.UserID,
				GroupID: group, CounterAccountID: common.Deref(o.CounterAccountID),
				CategoryID: common.Deref(o.CategoryID), Counterparty: o.Counterparty, ReversalOf: o.ID,
			})
			if err != nil {
				return err
			}
			posted = append(posted, e)
		}
		out, err = entriesOut(tx, posted...)
		return err
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&financeifacev1.ReverseEntryResponse{Entries: out}), nil
}
