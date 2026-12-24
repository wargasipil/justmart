package finance

import (
	"context"
	"sort"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// ListAccountEntries is an account's statement, newest first by when the
// money moved (occurred_at, then seq). An entry booked late but dated back
// (a reconcile as of a past moment, a back-dated capital) therefore sits at
// its own date, not at the top. Each row's balance_after is the running
// balance in that same order, so the column reads top-down without jumps;
// the newest row still carries the account's balance.
func (s *FinanceService) ListAccountEntries(
	ctx context.Context,
	req *connect.Request[financeifacev1.ListAccountEntriesRequest],
) (*connect.Response[financeifacev1.ListAccountEntriesResponse], error) {
	db := s.db.WithContext(ctx)
	if _, err := loadAccount(db, req.Msg.AccountId); err != nil {
		return nil, err
	}
	limit, offset := common.NormPage(req.Msg.Limit, req.Msg.Offset)
	var kinds []string
	for _, k := range req.Msg.Kinds {
		if name := kindToString(k); name != "" {
			kinds = append(kinds, name)
		}
	}
	base := func() *gorm.DB {
		q := db.Model(&model.FinancialAccountEntry{}).Where("account_id = ?", req.Msg.AccountId)
		if len(kinds) > 0 {
			q = q.Where("kind IN ?", kinds)
		}
		if req.Msg.FromUnix > 0 {
			q = q.Where("occurred_at >= ?", time.Unix(req.Msg.FromUnix, 0))
		}
		if req.Msg.ToUnix > 0 {
			q = q.Where("occurred_at < ?", time.Unix(req.Msg.ToUnix, 0))
		}
		// "Oleh" (card HS1): only what that person moved.
		if req.Msg.ActorId != "" {
			q = q.Where("actor_id = ?", req.Msg.ActorId)
		}
		return q
	}
	var total int64
	if err := base().Count(&total).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	sumIn, sumOut, err := entrySums(base())
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	var rows []model.FinancialAccountEntry
	if err := base().Order("occurred_at DESC, seq DESC").Offset(offset).Limit(limit).Find(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if err := runningBalances(db, req.Msg.AccountId, rows); err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	docs, err := entryDocsFor(db, rows)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := make([]*financeifacev1.AccountEntry, len(rows))
	for i := range rows {
		out[i] = entryToProto(&rows[i], docs)
	}
	return connect.NewResponse(&financeifacev1.ListAccountEntriesResponse{
		Entries: out, Total: int32(total), SumIn: sumIn, SumOut: sumOut,
	}), nil
}

// entrySums adds up money in and money out (out as a positive number) over
// every row q matches, not only the page: the account page's "Masuk / Keluar
// bulan ini" read it, and a page (capped at 1000 rows) undercounted a busy
// till. A cancelled row and its cancellation are left out, as they undo each
// other (the frontend's old monthFlows rule).
func entrySums(q *gorm.DB) (in, out int64, err error) {
	var sums struct {
		SumIn  int64
		SumOut int64
	}
	err = q.
		Where("reversal_of IS NULL").
		Where("NOT EXISTS (SELECT 1 FROM financial_account_entries r WHERE r.reversal_of = financial_account_entries.id)").
		Select("COALESCE(SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END), 0) AS sum_in, " +
			"COALESCE(SUM(CASE WHEN amount < 0 THEN -amount ELSE 0 END), 0) AS sum_out").
		Scan(&sums).Error
	return sums.SumIn, sums.SumOut, err
}

// entryBefore orders two entries by when the money moved, then by seq.
func entryBefore(a, b *model.FinancialAccountEntry) bool {
	if !a.OccurredAt.Equal(b.OccurredAt) {
		return a.OccurredAt.Before(b.OccurredAt)
	}
	return a.Seq < b.Seq
}

// runningBalances rewrites each row's BalanceAfter (in the response only;
// the stored column keeps the posting-order value) to the account's balance
// right after that entry in date order: every entry of the account before
// it in (occurred_at, seq) order, plus itself.
//
// Everything older than the page's oldest row is summed in SQL; the
// account's entries inside the page's span are walked in Go. The span is
// widened by a second on each side so the SQL never compares a stored
// timestamp for equality; the walk orders by the exact times.
func runningBalances(db *gorm.DB, accountID string, rows []model.FinancialAccountEntry) error {
	if len(rows) == 0 {
		return nil
	}
	oldest, newest := &rows[0], &rows[0]
	for i := range rows {
		if entryBefore(&rows[i], oldest) {
			oldest = &rows[i]
		}
		if entryBefore(newest, &rows[i]) {
			newest = &rows[i]
		}
	}
	lo := oldest.OccurredAt.Add(-time.Second)
	hi := newest.OccurredAt.Add(time.Second)

	var before int64
	if err := db.Model(&model.FinancialAccountEntry{}).
		Where("account_id = ? AND occurred_at < ?", accountID, lo).
		Select("COALESCE(SUM(amount), 0)").Scan(&before).Error; err != nil {
		return err
	}
	var span []model.FinancialAccountEntry
	if err := db.Select("id", "amount", "occurred_at", "seq").
		Where("account_id = ? AND occurred_at >= ? AND occurred_at < ?", accountID, lo, hi).
		Find(&span).Error; err != nil {
		return err
	}
	sort.Slice(span, func(i, j int) bool { return entryBefore(&span[i], &span[j]) })
	after := make(map[string]int64, len(span))
	run := before
	for i := range span {
		run += span[i].Amount
		after[span[i].ID] = run
	}
	for i := range rows {
		if v, ok := after[rows[i].ID]; ok {
			rows[i].BalanceAfter = v
		}
	}
	return nil
}
