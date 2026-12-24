package finance

import (
	"context"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// SetOpeningBalance sets or corrects an account's opening balance ("Saldo
// awal") after the account was made (v2.0.3). v2.0.1 opens a "Kas <gudang>"
// account at 0 for every warehouse and tells the owner to fill the drawer's
// opening balance, which until now only the create dialog could take.
//
// The ledger stays append-only: every opening entry still in force (not a
// reversal, not reversed; a 0 entry is left alone, it moves nothing) is
// undone by a reversing OPENING_BALANCE entry on its own date (reversal_of),
// then the new opening balance is posted on its day. Balances on every day
// therefore read as if the account had opened with the new figure.
//
// The day: opening_on 0 keeps the current opening moment, a moment on the
// same local day keeps it too (so the opening stays before that day's
// sales); another day starts at the moment sent. Refused: below 0, in the
// future, on an archived account, a date inside the closed period (Tutup
// buku: the new day, or the day of an opening it must undo), and a day after
// the account's first other movement (the opening comes first).
func (s *FinanceService) SetOpeningBalance(
	ctx context.Context,
	req *connect.Request[financeifacev1.SetOpeningBalanceRequest],
) (*connect.Response[financeifacev1.SetOpeningBalanceResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	if req.Msg.OpeningBalance < 0 {
		return nil, errs.Min("finance.opening_negative", "opening_balance", 0)
	}
	var requested time.Time
	if req.Msg.OpeningOn != 0 {
		if requested, err = s.occurredAt(req.Msg.OpeningOn); err != nil {
			return nil, err
		}
	}
	note := strings.TrimSpace(req.Msg.Note)

	var (
		acc    *model.FinancialAccount
		posted []*model.FinancialAccountEntry
		out    []*financeifacev1.AccountEntry
	)
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var err error
		if acc, err = lockAccount(tx, req.Msg.AccountId); err != nil {
			return err
		}
		if acc.Status != statusActive {
			return errArchived(acc)
		}
		var openings []model.FinancialAccountEntry
		if err := tx.Where("account_id = ? AND kind = ?", acc.ID, kindOpening).
			Order("occurred_at").Order("seq").Find(&openings).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		live, total, curAt := liveOpenings(openings, acc.CreatedAt)

		newAt := curAt
		if !requested.IsZero() && !sameLocalDay(requested, curAt) {
			newAt = requested
		}
		if newAt.Equal(curAt) && total == req.Msg.OpeningBalance {
			return nil // nothing changes
		}
		if err := common.RefuseClosedPeriod(tx, newAt); err != nil {
			return err
		}
		var first model.FinancialAccountEntry
		if err := tx.Where("account_id = ? AND kind <> ?", acc.ID, kindOpening).
			Order("occurred_at").Order("seq").Limit(1).Find(&first).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		// Only a moved day is checked (the opening moment in force stays where
		// it is), to the second: an event-fed entry can carry a coarser
		// timestamp than the opening made in the same second.
		if first.ID != "" && !newAt.Equal(curAt) && newAt.Unix() > first.OccurredAt.Unix() {
			return errs.Invalid("finance.opening_after_entries", &errorifacev1.InvalidFieldErr{
				Field: "date", Rule: "not_after_first_entry",
				Value: first.OccurredAt.In(time.Local).Format("2006-01-02"),
			})
		}
		for i := range live {
			o := &live[i]
			if err := common.RefuseClosedPeriod(tx, o.OccurredAt); err != nil {
				return err
			}
			e, err := post(tx, acc, entryArgs{
				Kind: kindOpening, Amount: -o.Amount, OccurredAt: o.OccurredAt,
				Note: note, ActorID: caller.UserID, ReversalOf: o.ID,
			})
			if err != nil {
				return err
			}
			posted = append(posted, e)
		}
		if req.Msg.OpeningBalance != 0 || len(live) == 0 {
			e, err := post(tx, acc, entryArgs{
				Kind: kindOpening, Amount: req.Msg.OpeningBalance, OccurredAt: newAt,
				Note: note, ActorID: caller.UserID,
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
	return connect.NewResponse(&financeifacev1.SetOpeningBalanceResponse{
		Account: s.toProto(s.db.WithContext(ctx), acc),
		Entries: out,
	}), nil
}

// liveOpenings reads an account's opening entries (oldest first): the
// non-zero ones still in force (neither a reversal nor reversed), their sum
// (zero entries add nothing), and the current opening moment: the earliest
// live non-zero entry, else the earliest live entry, else fallback (the
// account's creation).
func liveOpenings(rows []model.FinancialAccountEntry, fallback time.Time) (live []model.FinancialAccountEntry, total int64, at time.Time) {
	reversed := map[string]bool{}
	for _, r := range rows {
		if r.ReversalOf != nil {
			reversed[*r.ReversalOf] = true
		}
	}
	var zeroAt time.Time
	for _, r := range rows {
		if r.ReversalOf != nil || reversed[r.ID] {
			continue
		}
		if r.Amount == 0 {
			if zeroAt.IsZero() {
				zeroAt = r.OccurredAt
			}
			continue
		}
		live = append(live, r)
		total += r.Amount
		if at.IsZero() {
			at = r.OccurredAt
		}
	}
	switch {
	case !at.IsZero():
	case !zeroAt.IsZero():
		at = zeroAt
	default:
		at = fallback
	}
	return live, total, at
}

// sameLocalDay: a and b fall on the same calendar day in the shop's zone.
func sameLocalDay(a, b time.Time) bool {
	ay, am, ad := a.In(time.Local).Date()
	by, bm, bd := b.In(time.Local).Date()
	return ay == by && am == bm && ad == bd
}
