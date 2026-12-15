package finance

import (
	"context"
	"encoding/json"
	"strings"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// ReconcileAccount is the only way to adjust a balance: the owner says what is
// really in the account as of a moment (statement_at, default now), and the
// difference against the ledger's balance at that moment either posts as an
// ADJUSTMENT dated there (a note saying why is required) or, with record_only,
// is only recorded. Every call leaves a Reconciliation row (the history), and
// reconciled_at moves forward to statement_at.
//
// A cash count (cash accounts only) is stored with the row and its sum IS the
// actual balance. Booking a difference inside the closed period is refused
// (finance.period_closed); recording one is not, since it moves no money.
func (s *FinanceService) ReconcileAccount(
	ctx context.Context,
	req *connect.Request[financeifacev1.ReconcileAccountRequest],
) (*connect.Response[financeifacev1.ReconcileAccountResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	note := strings.TrimSpace(req.Msg.Note)
	statementAt, err := s.occurredAt(req.Msg.StatementAt)
	if err != nil {
		return nil, err
	}
	actual := req.Msg.ActualBalance
	countJSON := ""
	if len(req.Msg.CashCount) > 0 {
		var sum int64
		for _, l := range req.Msg.CashCount {
			if l.Denomination <= 0 || l.Count < 0 {
				return nil, common.TokenError(connect.CodeInvalidArgument, "finance.cash_count_invalid")
			}
			sum += l.Denomination * l.Count
		}
		if actual != 0 && actual != sum {
			return nil, common.TokenError(connect.CodeInvalidArgument, "finance.cash_count_mismatch")
		}
		actual = sum
		b, err := json.Marshal(cashCountJSON(req.Msg.CashCount))
		if err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		countJSON = string(b)
	}
	var (
		acc *model.FinancialAccount
		e   *model.FinancialAccountEntry
		rec model.FinancialAccountReconciliation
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
		if countJSON != "" && acc.Type != typeCash {
			return common.TokenError(connect.CodeInvalidArgument, "finance.cash_count_cash_only")
		}
		book := acc.Balance
		if req.Msg.StatementAt != 0 {
			if err := tx.Model(&model.FinancialAccountEntry{}).
				Where("account_id = ? AND occurred_at <= ?", acc.ID, statementAt).
				Select("COALESCE(SUM(amount), 0)").Scan(&book).Error; err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
		}
		diff := actual - book
		if diff != 0 && note == "" {
			return common.TokenError(connect.CodeInvalidArgument, "finance.note_required")
		}
		rec = model.FinancialAccountReconciliation{
			AccountID:     acc.ID,
			StatementAt:   statementAt,
			BookBalance:   book,
			ActualBalance: actual,
			Difference:    diff,
			Note:          note,
			CashCount:     countJSON,
			ActorID:       caller.UserID,
			CreatedAt:     s.now(),
		}
		if diff != 0 && !req.Msg.RecordOnly {
			if err := common.RefuseClosedPeriod(tx, statementAt); err != nil {
				return err
			}
			if e, err = post(tx, acc, entryArgs{Kind: kindAdjustment, Amount: diff, OccurredAt: statementAt,
				Note: note, ActorID: caller.UserID}); err != nil {
				return err
			}
			rec.Booked = true
			rec.EntryID = &e.ID
		}
		if err := tx.Create(&rec).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if acc.ReconciledAt == nil || statementAt.After(*acc.ReconciledAt) {
			acc.ReconciledAt = &statementAt
			return tx.Model(&model.FinancialAccount{}).Where("id = ?", acc.ID).
				Update("reconciled_at", statementAt).Error
		}
		return nil
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	resp := &financeifacev1.ReconcileAccountResponse{
		Difference:     rec.Difference,
		Account:        s.toProto(s.db.WithContext(ctx), acc),
		Reconciliation: reconciliationToProto(&rec),
	}
	if e != nil {
		resp.Entry = entryToProto(e, nil)
	}
	return connect.NewResponse(resp), nil
}

// countLine is the stored shape of one cash-count line.
type countLine struct {
	Denomination int64 `json:"denomination"`
	Count        int64 `json:"count"`
}

func cashCountJSON(lines []*financeifacev1.CashCountLine) []countLine {
	out := make([]countLine, len(lines))
	for i, l := range lines {
		out[i] = countLine{Denomination: l.Denomination, Count: l.Count}
	}
	return out
}

func reconciliationToProto(r *model.FinancialAccountReconciliation) *financeifacev1.Reconciliation {
	out := &financeifacev1.Reconciliation{
		Id:            r.ID,
		AccountId:     r.AccountID,
		StatementAt:   r.StatementAt.Unix(),
		BookBalance:   r.BookBalance,
		ActualBalance: r.ActualBalance,
		Difference:    r.Difference,
		Booked:        r.Booked,
		EntryId:       common.Deref(r.EntryID),
		Note:          r.Note,
		ActorId:       r.ActorID,
		CreatedAt:     r.CreatedAt.Unix(),
	}
	if r.CashCount != "" {
		var lines []countLine
		if json.Unmarshal([]byte(r.CashCount), &lines) == nil {
			for _, l := range lines {
				out.CashCount = append(out.CashCount,
					&financeifacev1.CashCountLine{Denomination: l.Denomination, Count: l.Count})
			}
		}
	}
	return out
}
