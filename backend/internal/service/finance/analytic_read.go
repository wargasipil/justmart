package finance

import (
	"database/sql"
	"sort"
	"time"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	metricifacev1 "github.com/justmart/backend/gen/metric_iface/v1"
	"github.com/justmart/backend/internal/metric"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// Accounts reads the ledger (financial_account_entries) live, booked on the local day the money moved (occurred_at),
// as GetFinanceReport does. A key's figures cover a SPAN of days:
//
//   - SUMMARY and ACCOUNT: the range.
//   - A time group: the period, cut to the range.
//   - Never past today: the ledger is read up to today's close only, and a period that starts after today has no
//     figures (all zero), as a stock position has none.
//
// opening_balance is the balance at the start of the span's first day, closing_balance at the close of its last, and
// the movements are summed over the span; so closing = opening + money_in − money_out holds on every row. Positions
// add up across accounts, so a headline (all accounts) is the sum of the account rows on every field.
//
// The read is three statements in one snapshot (loadLedger): one row per local day × account × kind from the earliest
// span to today, each account's balance, and anything dated after today. The opening is worked back from the balance,
// so the cost grows with the range, never with the shop's age.

// span is the days a key's figures cover, both inclusive. A span starting after today has no day read: its balances
// stand at today's close and nothing moved.
type span struct {
	first, last string
}

// spanOf is the span of a key of group g (a period's first day, or "" for SUMMARY and ACCOUNT). ok is false for a
// period that starts after today: it has no figures. A span may reach past today; the ledger is only read up to
// today's close (loadLedger), so its closing is today's.
func spanOf(g metricifacev1.GroupType, key string, f metric.Filters, today string) (span, bool, error) {
	s := span{first: f.DateMin, last: f.DateMax}
	if metric.IsTimeGroup(g) {
		if key > today {
			return span{}, false, nil
		}
		last, err := metric.BucketLastDay(g, key)
		if err != nil {
			return span{}, false, err
		}
		if key > s.first {
			s.first = key
		}
		if last < s.last {
			s.last = last
		}
	}
	return s, true, nil
}

// ledgerScope narrows the accounts: the account filter, and (for a fill of the ACCOUNT group) the asked accounts. A
// nil list means every account.
type ledgerScope struct {
	accounts []string
	keys     []string
}

func scopeOf(f metric.Filters) ledgerScope {
	var s ledgerScope
	if f.Has(metricifacev1.FilterType_FILTER_TYPE_ACCOUNT) {
		s.accounts = f.AccountIDs
	}
	return s
}

// apply narrows q to the scope's accounts, named by col (the entries' account_id, the accounts' id).
func (s ledgerScope) apply(q *gorm.DB, col string) *gorm.DB {
	if s.accounts != nil {
		q = q.Where(col+" IN ?", s.accounts)
	}
	if s.keys != nil {
		q = q.Where(col+" IN ?", s.keys)
	}
	return q
}

// dayRow is one local day's movements of one account and kind: money in and money out, both positive.
type dayRow struct {
	Day       string
	AccountID string
	Kind      string
	MoneyIn   int64
	MoneyOut  int64
}

// localMidnight is the instant a local calendar day starts.
func localMidnight(day string) (time.Time, error) {
	return time.ParseInLocation(metric.DayLayout, day, time.Local)
}

// loadLedger reads what the spans need: the movements of every day from `from` to today, per account and kind, sorted
// by day, and each account's balance at the start of `from`.
//
// That balance is NOT a sum of everything before `from` (a scan of the shop's whole history, which on SQLite grew to
// most of a second for a busy shop three years old). The ledger keeps every account's balance equal to the sum of
// its entries (post() writes both under one lock; requireBalanced pins it), so the balance before `from` is today's
// balance less what moved from `from` on: the day rows just read, and anything dated after today. The read costs what
// the range costs, whatever the shop's age.
func loadLedger(db *gorm.DB, s ledgerScope, from, today string) (map[string]int64, []dayRow, error) {
	start, err := localMidnight(from)
	if err != nil {
		return nil, nil, err
	}
	todayStart, err := localMidnight(today)
	if err != nil {
		return nil, nil, err
	}
	end := todayStart.AddDate(0, 0, 1)

	var rows []dayRow
	day := common.LocalDayKeyExpr(db, "occurred_at")
	if err := s.apply(db.Model(&model.FinancialAccountEntry{}), "account_id").
		Select(day+` AS day, CAST(account_id AS TEXT) AS account_id, kind,
		  COALESCE(SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END), 0) AS money_in,
		  COALESCE(SUM(CASE WHEN amount < 0 THEN -amount ELSE 0 END), 0) AS money_out`).
		Where("occurred_at >= ? AND occurred_at < ?", start, end).
		Group(day + ", account_id, kind").Scan(&rows).Error; err != nil {
		return nil, nil, err
	}
	sort.SliceStable(rows, func(i, j int) bool { return rows[i].Day < rows[j].Day })

	var balances []struct {
		ID      string
		Balance int64
	}
	if err := s.apply(db.Model(&model.FinancialAccount{}), "id").
		Select("CAST(id AS TEXT) AS id, balance").Scan(&balances).Error; err != nil {
		return nil, nil, err
	}
	var later []struct {
		AccountID string
		Total     int64
	}
	if err := s.apply(db.Model(&model.FinancialAccountEntry{}), "account_id").
		Select("CAST(account_id AS TEXT) AS account_id, COALESCE(SUM(amount), 0) AS total").
		Where("occurred_at >= ?", end).
		Group("account_id").Scan(&later).Error; err != nil {
		return nil, nil, err
	}

	base := make(map[string]int64, len(balances))
	for _, b := range balances {
		base[b.ID] = b.Balance
	}
	for _, l := range later {
		base[l.AccountID] -= l.Total
	}
	for _, r := range rows {
		base[r.AccountID] -= r.MoneyIn - r.MoneyOut
	}
	return base, rows, nil
}

// snapshot runs loadLedger's three reads as ONE view of the ledger: a balance read after a posting landed, beside day
// rows read before it, would put that posting into the opening twice over. SQLite's pool is one connection, so a
// transaction alone keeps every writer out until it ends; on Postgres a REPEATABLE READ transaction reads one
// snapshot for all three statements (READ COMMITTED would take a new one per statement).
func snapshot(db *gorm.DB, fn func(tx *gorm.DB) error) error {
	var opts *sql.TxOptions
	if !common.IsSQLite(db) {
		opts = &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true}
	}
	return db.Transaction(fn, opts)
}

// figures reads Accounts over each span, per account: the answer holds one map per span (in the spans' order), keyed
// by account id. An account with no balance and no movement over a span has no row there.
func figures(db *gorm.DB, s ledgerScope, spans []span, today string) ([]map[string]*financeifacev1.FinanceAccountsMetric, error) {
	out := make([]map[string]*financeifacev1.FinanceAccountsMetric, len(spans))
	if len(spans) == 0 {
		return out, nil
	}
	from := today
	for _, sp := range spans {
		if sp.first < from {
			from = sp.first
		}
	}
	var base map[string]int64
	var rows []dayRow
	err := snapshot(db, func(tx *gorm.DB) error {
		var err error
		base, rows, err = loadLedger(tx, s, from, today)
		return err
	})
	if err != nil {
		return nil, err
	}

	// Each account's running change from `from` on, at the close of each day it moved: a span's opening is the base
	// plus the change before its first day.
	type running struct {
		days []string
		cum  []int64
	}
	runs := map[string]*running{}
	for _, r := range rows {
		run := runs[r.AccountID]
		if run == nil {
			run = &running{}
			runs[r.AccountID] = run
		}
		net := r.MoneyIn - r.MoneyOut
		if n := len(run.days); n > 0 && run.days[n-1] == r.Day {
			run.cum[n-1] += net
			continue
		}
		prev := int64(0)
		if n := len(run.cum); n > 0 {
			prev = run.cum[n-1]
		}
		run.days = append(run.days, r.Day)
		run.cum = append(run.cum, prev+net)
	}
	accounts := map[string]bool{}
	for id := range base {
		accounts[id] = true
	}
	for id := range runs {
		accounts[id] = true
	}
	openingOf := func(id, first string) int64 {
		v := base[id]
		if run := runs[id]; run != nil {
			if i := sort.SearchStrings(run.days, first); i > 0 {
				v += run.cum[i-1]
			}
		}
		return v
	}

	for i, sp := range spans {
		byAccount := map[string]*financeifacev1.FinanceAccountsMetric{}
		for id := range accounts {
			byAccount[id] = &financeifacev1.FinanceAccountsMetric{OpeningBalance: openingOf(id, sp.first)}
		}
		lo := sort.Search(len(rows), func(j int) bool { return rows[j].Day >= sp.first })
		for _, r := range rows[lo:] {
			if r.Day > sp.last {
				break
			}
			addMovement(byAccount[r.AccountID], r)
		}
		for id, m := range byAccount {
			m.ClosingBalance = m.OpeningBalance + m.MoneyIn - m.MoneyOut
			if isZero(m) {
				delete(byAccount, id)
			}
		}
		out[i] = byAccount
	}
	return out, nil
}

// addMovement books one day's movements of one kind. A kind that only ever moves one way (a sale brings money in) is
// booked as its net in that direction; transfers, capital and adjustments move both ways and keep their two sides.
// Every movement counts in money_in / money_out, so a kind added later still balances the row.
func addMovement(m *financeifacev1.FinanceAccountsMetric, r dayRow) {
	m.MoneyIn += r.MoneyIn
	m.MoneyOut += r.MoneyOut
	switch r.Kind {
	case kindSale:
		m.SalesIn += r.MoneyIn - r.MoneyOut
	case kindSaleRefund:
		m.RefundsOut += r.MoneyOut - r.MoneyIn
	case kindSupplierPayment:
		m.SupplierPaymentsOut += r.MoneyOut - r.MoneyIn
	case kindOpening:
		m.OpeningEntriesIn += r.MoneyIn - r.MoneyOut
	case kindTransfer:
		m.TransfersIn += r.MoneyIn
		m.TransfersOut += r.MoneyOut
	case kindCapital:
		m.CapitalIn += r.MoneyIn
		m.CapitalOut += r.MoneyOut
	case kindAdjustment:
		m.AdjustmentsIn += r.MoneyIn
		m.AdjustmentsOut += r.MoneyOut
	case kindIncome:
		m.IncomeIn += r.MoneyIn
		m.IncomeOut += r.MoneyOut
	case kindExpense, kindTransferFee:
		m.ExpensesIn += r.MoneyIn
		m.ExpensesOut += r.MoneyOut
	}
}

// isZero reports whether a row has nothing at all: no balance at either end and no movement.
func isZero(m *financeifacev1.FinanceAccountsMetric) bool {
	return proto.Equal(m, &financeifacev1.FinanceAccountsMetric{})
}

// sumAccounts adds the account rows into one: every field, positions included (they add up across accounts).
func sumAccounts(rows map[string]*financeifacev1.FinanceAccountsMetric) *financeifacev1.FinanceAccountsMetric {
	total := &financeifacev1.FinanceAccountsMetric{}
	t := total.ProtoReflect()
	fields := t.Descriptor().Fields()
	for _, m := range rows {
		r := m.ProtoReflect()
		for i := range fields.Len() {
			f := fields.Get(i)
			t.Set(f, protoreflect.ValueOfInt64(t.Get(f).Int()+r.Get(f).Int()))
		}
	}
	return total
}

// accountsSummary is the headline: every account in scope over the range, summed.
func accountsSummary(db *gorm.DB, f metric.Filters) (proto.Message, error) {
	today := metric.Today()
	sp, _, err := spanOf(metricifacev1.GroupType_GROUP_TYPE_SUMMARY, "", f, today)
	if err != nil {
		return nil, err
	}
	all, err := figures(db, scopeOf(f), []span{sp}, today)
	if err != nil {
		return nil, err
	}
	return sumAccounts(all[0]), nil
}

// accountsFill reads the asked keys; a key with nothing is left out (the caller zero-fills it).
func accountsFill(db *gorm.DB, g metricifacev1.GroupType, f metric.Filters, keys []string) (map[string]proto.Message, error) {
	out := map[string]proto.Message{}
	if len(keys) == 0 {
		return out, nil
	}
	today := metric.Today()
	s := scopeOf(f)
	if !metric.IsTimeGroup(g) {
		sp, _, err := spanOf(g, "", f, today)
		if err != nil {
			return nil, err
		}
		s.keys = keys
		all, err := figures(db, s, []span{sp}, today)
		if err != nil {
			return nil, err
		}
		for id, m := range all[0] {
			out[id] = m
		}
		return out, nil
	}
	spans, owners, err := periodSpans(g, keys, f, today)
	if err != nil {
		return nil, err
	}
	all, err := figures(db, s, spans, today)
	if err != nil {
		return nil, err
	}
	for i, rows := range all {
		if len(rows) > 0 {
			out[owners[i]] = sumAccounts(rows)
		}
	}
	return out, nil
}

// periodSpans is the span of every period key that has started by today, with the key each span belongs to.
func periodSpans(g metricifacev1.GroupType, keys []string, f metric.Filters, today string) ([]span, []string, error) {
	var spans []span
	var owners []string
	for _, k := range keys {
		sp, ok, err := spanOf(g, k, f, today)
		if err != nil {
			return nil, nil, err
		}
		if ok {
			spans = append(spans, sp)
			owners = append(owners, k)
		}
	}
	return spans, owners, nil
}

// accountsSearch ranks one page of keys (limit + 1 read) by the sorted field; the key DESC breaks every tie. Only keys
// with a balance or a movement (figures has no row for any other).
func accountsSearch(db *gorm.DB, q metric.SearchQuery) ([]string, error) {
	today := metric.Today()
	s := scopeOf(q.Filters)
	type ranked struct {
		key   string
		value int64
	}
	var list []ranked
	valueOf := func(m *financeifacev1.FinanceAccountsMetric) int64 { return m.ProtoReflect().Get(q.Field).Int() }
	if metric.IsTimeGroup(q.Group) {
		buckets, err := metric.Buckets(q.Group, q.Filters.DateMin, q.Filters.DateMax)
		if err != nil {
			return nil, err
		}
		spans, owners, err := periodSpans(q.Group, buckets, q.Filters, today)
		if err != nil {
			return nil, err
		}
		all, err := figures(db, s, spans, today)
		if err != nil {
			return nil, err
		}
		for i, rows := range all {
			if len(rows) > 0 {
				list = append(list, ranked{owners[i], valueOf(sumAccounts(rows))})
			}
		}
	} else {
		sp, _, err := spanOf(q.Group, "", q.Filters, today)
		if err != nil {
			return nil, err
		}
		all, err := figures(db, s, []span{sp}, today)
		if err != nil {
			return nil, err
		}
		for id, m := range all[0] {
			list = append(list, ranked{id, valueOf(m)})
		}
	}
	sort.Slice(list, func(i, j int) bool {
		if list[i].value != list[j].value {
			if q.Asc {
				return list[i].value < list[j].value
			}
			return list[i].value > list[j].value
		}
		return list[i].key > list[j].key
	})
	var keys []string
	for i := q.Offset; i < len(list) && i < q.Offset+q.Limit+1; i++ {
		keys = append(keys, list[i].key)
	}
	return keys, nil
}
