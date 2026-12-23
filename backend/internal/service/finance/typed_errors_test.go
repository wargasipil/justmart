package finance_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
)

func finDetail(t *testing.T, err error) *pb.FinanceServiceErr {
	t.Helper()
	d, ok := errs.Detail[*pb.FinanceServiceErr](err)
	require.True(t, ok, "a FinanceServiceErr detail: %v", err)
	return d
}

// Typed errors (docs/errors.md, card E4): Kas & bank and Tutup buku say what
// is wrong with the data a shop user needs: the account and its balance, the
// warehouses using it, the closing day, the category's kind, the entry.
// acceptance: ERR-36
func TestTypedErrors_KeuanganRefusalsCarryData(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas Toko", 50_000)
	bca := e.bank(t, "BCA", 0)

	// Archiving an account that still holds money: its name and balance.
	_, err := e.svc.ArchiveAccount(e.ctx, connect.NewRequest(&pb.ArchiveAccountRequest{Id: kas.Id}))
	require.Equal(t, "finance.balance_not_zero", errs.Token(err))
	bz := finDetail(t, err).GetBalanceNotZero()
	require.Equal(t, "Kas Toko", bz.GetAccountName())
	require.Equal(t, int64(50_000), bz.GetBalanceAmount())

	// An empty account still receiving a warehouse's sales names the warehouse.
	wh := e.defaultWarehouse(t)
	_, err = e.svc.SetWarehouseAccounts(e.ctx, connect.NewRequest(&pb.SetWarehouseAccountsRequest{WarehouseId: wh, CashAccountId: bca.Id}))
	require.NoError(t, err)
	_, err = e.svc.ArchiveAccount(e.ctx, connect.NewRequest(&pb.ArchiveAccountRequest{Id: bca.Id}))
	require.Equal(t, "finance.account_in_use", errs.Token(err))
	use := finDetail(t, err).GetAccountInUse()
	require.Equal(t, "BCA", use.GetAccountName())
	var whRow model.Warehouse
	require.NoError(t, e.db.Where("id = ?", wh).First(&whRow).Error)
	require.Equal(t, []string{whRow.Name}, use.GetWarehouseNames())

	// A transfer to itself; a negative fee; a taken name.
	_, err = e.svc.TransferFunds(e.ctx, connect.NewRequest(&pb.TransferFundsRequest{FromAccountId: kas.Id, ToAccountId: kas.Id, Amount: 1}))
	require.Equal(t, "finance.same_account", errs.Token(err))
	same := finDetail(t, err).GetSameAccount()
	require.Equal(t, "Kas Toko", same.GetAccountName())
	require.Equal(t, "to_account_id", same.GetField())
	_, err = e.svc.TransferFunds(e.ctx, connect.NewRequest(&pb.TransferFundsRequest{FromAccountId: kas.Id, ToAccountId: bca.Id, Amount: 1, Fee: -1}))
	require.Equal(t, "fee", errs.CommonOf(err).GetInvalidField().GetField())
	_, err = e.svc.CreateAccount(e.ctx, connect.NewRequest(&pb.CreateAccountRequest{Type: pb.AccountType_ACCOUNT_TYPE_CASH, Name: "kas toko"}))
	require.Equal(t, connect.CodeAlreadyExists, connect.CodeOf(err))
	tk := errs.CommonOf(err).GetTaken()
	require.Equal(t, "kas toko", tk.GetValue())
	require.Equal(t, kas.Id, tk.GetOtherId())
	require.Equal(t, "Kas Toko", tk.GetOtherName())

	// A future date is a rule on the date field.
	_, err = e.svc.RecordCapital(e.ctx, connect.NewRequest(&pb.RecordCapitalRequest{
		AccountId: kas.Id, Direction: pb.CapitalDirection_CAPITAL_DIRECTION_IN, Amount: 1, OccurredOn: time.Now().Add(72 * time.Hour).Unix()}))
	require.Equal(t, "finance.date_in_future", errs.Token(err))
	require.Equal(t, "date", errs.CommonOf(err).GetInvalidField().GetField())
	require.Equal(t, "not_future", errs.CommonOf(err).GetInvalidField().GetRule())

	// An income category used for an expense: its name and both kinds.
	_, err = e.svc.RecordExpense(e.ctx, connect.NewRequest(&pb.RecordExpenseRequest{AccountId: kas.Id, Amount: 1, CategoryId: e.incomeCat(t)}))
	require.Equal(t, "finance.category_kind_mismatch", errs.Token(err))
	km := finDetail(t, err).GetCategoryKindMismatch()
	require.Equal(t, "Lain-lain", km.GetCategoryName())
	require.Equal(t, "INCOME", km.GetCategoryKind())
	require.Equal(t, "EXPENSE", km.GetWantedKind())
	require.Equal(t, "category_id", km.GetField())

	// Reversing twice, and reversing a reversal.
	x := e.expense(t, kas.Id, 1_000)
	rev, err := e.svc.ReverseEntry(e.ctx, connect.NewRequest(&pb.ReverseEntryRequest{EntryId: x.Id, Note: "salah"}))
	require.NoError(t, err)
	_, err = e.svc.ReverseEntry(e.ctx, connect.NewRequest(&pb.ReverseEntryRequest{EntryId: x.Id, Note: "lagi"}))
	require.Equal(t, "finance.entry_already_reversed", errs.Token(err))
	require.Equal(t, "EXPENSE", finDetail(t, err).GetEntryAlreadyReversed().GetKind())
	_, err = e.svc.ReverseEntry(e.ctx, connect.NewRequest(&pb.ReverseEntryRequest{EntryId: rev.Msg.Entries[0].Id, Note: "lagi"}))
	require.Equal(t, "finance.entry_not_reversible", errs.Token(err))
	require.NotNil(t, finDetail(t, err).GetEntryIsReversal())

	// A note-by-note count on a bank account; a count that disagrees.
	_, err = e.svc.ReconcileAccount(e.ctx, connect.NewRequest(&pb.ReconcileAccountRequest{
		AccountId: bca.Id, CashCount: []*pb.CashCountLine{{Denomination: 50_000, Count: 1}}}))
	require.Equal(t, "finance.cash_count_cash_only", errs.Token(err))
	require.Equal(t, "BCA", finDetail(t, err).GetCashCountCashOnly().GetAccountName())
	_, err = e.svc.ReconcileAccount(e.ctx, connect.NewRequest(&pb.ReconcileAccountRequest{
		AccountId: kas.Id, ActualBalance: 60_000, CashCount: []*pb.CashCountLine{{Denomination: 50_000, Count: 1}}}))
	require.Equal(t, "finance.cash_count_mismatch", errs.Token(err))
	mm := finDetail(t, err).GetCashCountMismatch()
	require.Equal(t, int64(50_000), mm.GetCountedAmount())
	require.Equal(t, int64(60_000), mm.GetActualAmount())
	// A difference without a note: the difference itself, on the note field.
	_, err = e.svc.ReconcileAccount(e.ctx, connect.NewRequest(&pb.ReconcileAccountRequest{AccountId: kas.Id, ActualBalance: 40_000}))
	require.Equal(t, "finance.note_required", errs.Token(err))
	nr := finDetail(t, err).GetNoteRequired()
	require.Equal(t, "note", nr.GetField())
	require.Equal(t, int64(40_000)-e.get(t, kas.Id).Balance, nr.GetDifferenceAmount())
}

// Tutup buku: every refusal names the closing day.
// acceptance: ERR-36
func TestTypedErrors_BooksNameTheClosingDay(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas", 10_000)

	_, err := e.svc.ReopenBooks(e.ctx, connect.NewRequest(&pb.ReopenBooksRequest{Reason: "x"}))
	require.Equal(t, "finance.books_not_closed", errs.Token(err))
	require.NotNil(t, finDetail(t, err).GetBooksNotClosed())

	day := e.closeThrough(t, 3)
	closedUnix := daysAgo(3)

	// A hand posting inside the closed period: the last closed day and the date.
	inside := daysAgo(5) + 3600
	_, err = e.svc.RecordIncome(e.ctx, connect.NewRequest(&pb.RecordIncomeRequest{AccountId: kas.Id, Amount: 1, CategoryId: e.incomeCat(t), OccurredOn: inside}))
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
	require.Equal(t, "finance.period_closed", errs.Token(err))
	pc := finDetail(t, err).GetPeriodClosed()
	require.Equal(t, closedUnix, pc.GetClosedThroughUnix())
	require.Equal(t, inside, pc.GetDateUnix())

	// Closing an earlier day: already closed through `day`.
	earlier := time.Unix(daysAgo(5), 0).Format("2006-01-02")
	_, err = e.svc.CloseBooks(e.ctx, connect.NewRequest(&pb.CloseBooksRequest{ClosedThrough: earlier}))
	require.Equal(t, "finance.books_already_closed", errs.Token(err))
	ac := finDetail(t, err).GetBooksAlreadyClosed()
	require.Equal(t, closedUnix, ac.GetClosedThroughUnix())
	require.Equal(t, daysAgo(5), ac.GetRequestedUnix())

	// Today cannot be closed; a bad date is a date rule.
	today := time.Now().Format("2006-01-02")
	_, err = e.svc.CloseBooks(e.ctx, connect.NewRequest(&pb.CloseBooksRequest{ClosedThrough: today}))
	require.Equal(t, "finance.close_date_invalid", errs.Token(err))
	require.Equal(t, daysAgo(0), finDetail(t, err).GetCloseDateNotPast().GetRequestedUnix())
	_, err = e.svc.CloseBooks(e.ctx, connect.NewRequest(&pb.CloseBooksRequest{ClosedThrough: "31-12-2026"}))
	inv := errs.CommonOf(err).GetInvalidField()
	require.Equal(t, "closed_through", inv.GetField())
	require.Equal(t, "date", inv.GetRule())

	// Reopening to a day not before the current one.
	_, err = e.svc.ReopenBooks(e.ctx, connect.NewRequest(&pb.ReopenBooksRequest{Reason: "koreksi", ClosedThrough: day}))
	require.Equal(t, "finance.close_date_invalid", errs.Token(err))
	rd := finDetail(t, err).GetReopenDateInvalid()
	require.Equal(t, closedUnix, rd.GetClosedThroughUnix())
	require.Equal(t, closedUnix, rd.GetRequestedUnix())
}

// Aset tetap and Pajak: the asset, its dates and cost; the month's tax.
// acceptance: ERR-36
func TestTypedErrors_AssetsAndTaxCarryData(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	bought := time.Unix(daysAgo(30), 0).Format("2006-01-02")
	_, err := e.svc.CreateFixedAsset(e.ctx, connect.NewRequest(&pb.CreateFixedAssetRequest{
		Name: "Kulkas", PurchaseDate: bought, Cost: 3_000_000, UsefulLifeMonths: 48, ResidualValue: 3_000_000}))
	require.Equal(t, "finance.asset_residual_invalid", errs.Token(err))
	ri := finDetail(t, err).GetAssetResidualInvalid()
	require.Equal(t, int64(3_000_000), ri.GetCostAmount())
	require.Equal(t, "residual_value", ri.GetField())
	_, err = e.svc.CreateFixedAsset(e.ctx, connect.NewRequest(&pb.CreateFixedAssetRequest{
		Name: "Kulkas", PurchaseDate: bought, Cost: 3_000_000, UsefulLifeMonths: 2000}))
	inv := errs.CommonOf(err).GetInvalidField()
	require.Equal(t, "useful_life_months", inv.GetField())
	require.Equal(t, int64(1200), inv.GetMax())

	created, err := e.svc.CreateFixedAsset(e.ctx, connect.NewRequest(&pb.CreateFixedAssetRequest{
		Name: "Kulkas", PurchaseDate: bought, Cost: 3_000_000, UsefulLifeMonths: 48}))
	require.NoError(t, err)
	id := created.Msg.Asset.Id
	before := time.Unix(daysAgo(40), 0).Format("2006-01-02")
	_, err = e.svc.DisposeFixedAsset(e.ctx, connect.NewRequest(&pb.DisposeFixedAssetRequest{Id: id, DisposedDate: before}))
	require.Equal(t, "finance.asset_date_invalid", errs.Token(err))
	bp := finDetail(t, err).GetAssetDateBeforePurchase()
	require.Equal(t, "Kulkas", bp.GetAssetName())
	require.Equal(t, daysAgo(30), bp.GetPurchaseUnix())

	gone := time.Unix(daysAgo(1), 0).Format("2006-01-02")
	_, err = e.svc.DisposeFixedAsset(e.ctx, connect.NewRequest(&pb.DisposeFixedAssetRequest{Id: id, DisposedDate: gone}))
	require.NoError(t, err)
	_, err = e.svc.DisposeFixedAsset(e.ctx, connect.NewRequest(&pb.DisposeFixedAssetRequest{Id: id, DisposedDate: gone}))
	require.Equal(t, "finance.asset_disposed", errs.Token(err))
	ad := finDetail(t, err).GetAssetDisposed()
	require.Equal(t, "Kulkas", ad.GetAssetName())
	require.Equal(t, daysAgo(1), ad.GetDisposedUnix())

	_, err = e.svc.GetFixedAsset(e.ctx, connect.NewRequest(&pb.GetFixedAssetRequest{Id: "00000000-0000-0000-0000-00000000dead"}))
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(err))
	require.Equal(t, "fixed_asset", errs.CommonOf(err).GetNotFound().GetEntity())

	// A tax month with nothing owed: any payment is too much, with the month.
	kas := e.cash(t, "Kas", 100_000)
	month := time.Now().AddDate(0, -1, 0).Format("2006-01")
	_, err = e.svc.PayTax(e.ctx, connect.NewRequest(&pb.PayTaxRequest{Period: month, AccountId: kas.Id, Amount: 5_000}))
	require.Equal(t, "finance.tax_overpaid", errs.Token(err))
	to := finDetail(t, err).GetTaxOverpaid()
	start, _ := time.ParseInLocation("2006-01", month, time.Local)
	require.Equal(t, start.Unix(), to.GetPeriodMonthUnix())
	require.Equal(t, int64(0), to.GetOwedAmount())
	require.Equal(t, int64(5_000), to.GetRequestedAmount())
	_, err = e.svc.PayTax(e.ctx, connect.NewRequest(&pb.PayTaxRequest{Period: "2026/01", AccountId: kas.Id, Amount: 1}))
	require.Equal(t, "statement.month_invalid", errs.Token(err))
	require.Equal(t, "period", errs.CommonOf(err).GetInvalidField().GetField())
	require.Equal(t, "month", errs.CommonOf(err).GetInvalidField().GetRule())
}
