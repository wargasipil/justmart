package finance

import (
	"sort"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// The finance service's typed errors (docs/errors.md, card E4): the token
// stays the Connect message (what the old screens at /lama map), the detail
// is a FinanceServiceErr case or a CommonErr for the errors every service has.
// Field names follow the frontend's catalog fields ("date" for any date a
// hand posting is dated, "amount", "account_id", ...) so the dialogs keep
// putting a refusal on the same input.

func finErr(code connect.Code, token string, e *financeifacev1.FinanceServiceErr) *connect.Error {
	return errs.New(code, token, e)
}

func errAccountNotFound(id string) *connect.Error {
	return errs.NotFound("finance.account_not_found", "account", id, "")
}

func errArchived(acc *model.FinancialAccount) *connect.Error {
	return errs.Archived("finance.account_archived", "account", acc.ID, acc.Name)
}

func errAssetNotFound(id string) *connect.Error {
	return errs.NotFound("finance.asset_not_found", "fixed_asset", id, "")
}

func errCategoryNotFound(id string) *connect.Error {
	return errs.Common(connect.CodeNotFound, "finance.category_not_found", &errorifacev1.CommonErr{Error: &errorifacev1.CommonErr_NotFound{
		NotFound: &errorifacev1.NotFoundErr{Entity: "finance_category", Id: id},
	}})
}

// errAmount: an amount below its minimum (1 Rupiah unless said otherwise).
func errAmount(field string, min int64) *connect.Error {
	return errs.Min("finance.amount_invalid", field, min)
}

// errDateInFuture: money that has not moved yet is not on the books.
func errDateInFuture(unixSec int64) *connect.Error {
	return errs.Invalid("finance.date_in_future", &errorifacev1.InvalidFieldErr{Field: "date", Rule: "not_future", Value: time.Unix(unixSec, 0).In(time.Local).Format("2006-01-02")})
}

func errCloseDateInvalid(value string) *connect.Error {
	return errs.Invalid("finance.close_date_invalid", &errorifacev1.InvalidFieldErr{Field: "closed_through", Rule: "date", Value: value})
}

// dayUnix is a closed_through / asset date ("YYYY-MM-DD") as its local midnight.
func dayUnix(day string) int64 {
	d, err := time.ParseInLocation(common.ClosedThroughLayout, day, time.Local)
	if err != nil {
		return 0
	}
	return d.Unix()
}

func errCloseDateNotPast(to string) *connect.Error {
	return finErr(connect.CodeInvalidArgument, "finance.close_date_invalid", &financeifacev1.FinanceServiceErr{
		Error: &financeifacev1.FinanceServiceErr_CloseDateNotPast{CloseDateNotPast: &financeifacev1.CloseDateNotPastErr{
			Field: "closed_through", RequestedUnix: dayUnix(to),
		}},
	})
}

func errBooksAlreadyClosed(closed, to string) *connect.Error {
	return finErr(connect.CodeFailedPrecondition, "finance.books_already_closed", &financeifacev1.FinanceServiceErr{
		Error: &financeifacev1.FinanceServiceErr_BooksAlreadyClosed{BooksAlreadyClosed: &financeifacev1.BooksAlreadyClosedErr{
			Field: "closed_through", ClosedThroughUnix: dayUnix(closed), RequestedUnix: dayUnix(to),
		}},
	})
}

func errBooksNotClosed() *connect.Error {
	return finErr(connect.CodeFailedPrecondition, "finance.books_not_closed", &financeifacev1.FinanceServiceErr{
		Error: &financeifacev1.FinanceServiceErr_BooksNotClosed{BooksNotClosed: &financeifacev1.BooksNotClosedErr{}},
	})
}

func errReopenDateInvalid(closed, to string) *connect.Error {
	return finErr(connect.CodeInvalidArgument, "finance.close_date_invalid", &financeifacev1.FinanceServiceErr{
		Error: &financeifacev1.FinanceServiceErr_ReopenDateInvalid{ReopenDateInvalid: &financeifacev1.ReopenDateInvalidErr{
			Field: "closed_through", ClosedThroughUnix: dayUnix(closed), RequestedUnix: dayUnix(to),
		}},
	})
}

func errBalanceNotZero(acc *model.FinancialAccount) *connect.Error {
	return finErr(connect.CodeFailedPrecondition, "finance.balance_not_zero", &financeifacev1.FinanceServiceErr{
		Error: &financeifacev1.FinanceServiceErr_BalanceNotZero{BalanceNotZero: &financeifacev1.BalanceNotZeroErr{
			AccountId: acc.ID, AccountName: acc.Name, BalanceAmount: acc.Balance,
		}},
	})
}

// errAccountInUse names the warehouses whose takings land in the account.
func errAccountInUse(tx *gorm.DB, acc *model.FinancialAccount) *connect.Error {
	var names []string
	_ = tx.Model(&model.Warehouse{}).
		Where("cash_account_id = ? OR non_cash_account_id = ?", acc.ID, acc.ID).
		Pluck("name", &names).Error
	sort.Strings(names)
	return finErr(connect.CodeFailedPrecondition, "finance.account_in_use", &financeifacev1.FinanceServiceErr{
		Error: &financeifacev1.FinanceServiceErr_AccountInUse{AccountInUse: &financeifacev1.AccountInUseErr{
			AccountId: acc.ID, AccountName: acc.Name, WarehouseNames: names,
		}},
	})
}

func errSameAccount(tx *gorm.DB, id string) *connect.Error {
	var a model.FinancialAccount
	_ = tx.Select("id", "name").Where("id = ?", id).Limit(1).Find(&a).Error
	return finErr(connect.CodeInvalidArgument, "finance.same_account", &financeifacev1.FinanceServiceErr{
		Error: &financeifacev1.FinanceServiceErr_SameAccount{SameAccount: &financeifacev1.SameAccountErr{
			Field: "to_account_id", AccountId: id, AccountName: a.Name,
		}},
	})
}

func errNameTaken(tx *gorm.DB, name, exceptID string) *connect.Error {
	var other model.FinancialAccount
	q := tx.Select("id", "name").Where("LOWER(name) = LOWER(?)", name)
	if exceptID != "" {
		q = q.Where("id <> ?", exceptID)
	}
	_ = q.Limit(1).Find(&other).Error
	return errs.Taken("finance.name_taken", "account", "name", name, other.ID, other.Name)
}

func errCategoryNameTaken(tx *gorm.DB, kind, name, exceptID string) *connect.Error {
	var other model.FinanceCategory
	q := tx.Select("id", "name").Where("kind = ? AND LOWER(name) = LOWER(?)", kind, name)
	if exceptID != "" {
		q = q.Where("id <> ?", exceptID)
	}
	_ = q.Limit(1).Find(&other).Error
	return errs.Taken("finance.category_name_taken", "finance_category", "name", name, other.ID, other.Name)
}

func errCategoryKindMismatch(c *model.FinanceCategory, want string) *connect.Error {
	return finErr(connect.CodeInvalidArgument, "finance.category_kind_mismatch", &financeifacev1.FinanceServiceErr{
		Error: &financeifacev1.FinanceServiceErr_CategoryKindMismatch{CategoryKindMismatch: &financeifacev1.CategoryKindMismatchErr{
			Field: "category_id", CategoryId: c.ID, CategoryName: c.Name, CategoryKind: c.Kind, WantedKind: want,
		}},
	})
}

func errCategoryArchived(c *model.FinanceCategory) *connect.Error {
	return errs.Archived("finance.category_archived", "finance_category", c.ID, c.Name)
}

// errEntryNotReversible: a kind Batalkan transaksi does not undo, or an
// entry that is itself a reversal.
func errEntryNotReversible(e *model.FinancialAccountEntry) *connect.Error {
	m := &financeifacev1.EntryNotReversibleErr{EntryId: e.ID, Kind: e.Kind}
	if e.ReversalOf != nil {
		return finErr(connect.CodeFailedPrecondition, "finance.entry_not_reversible", &financeifacev1.FinanceServiceErr{
			Error: &financeifacev1.FinanceServiceErr_EntryIsReversal{EntryIsReversal: m},
		})
	}
	return finErr(connect.CodeFailedPrecondition, "finance.entry_not_reversible", &financeifacev1.FinanceServiceErr{
		Error: &financeifacev1.FinanceServiceErr_EntryNotReversible{EntryNotReversible: m},
	})
}

func errEntryAlreadyReversed(e *model.FinancialAccountEntry) *connect.Error {
	return finErr(connect.CodeFailedPrecondition, "finance.entry_already_reversed", &financeifacev1.FinanceServiceErr{
		Error: &financeifacev1.FinanceServiceErr_EntryAlreadyReversed{EntryAlreadyReversed: &financeifacev1.EntryAlreadyReversedErr{
			EntryId: e.ID, Kind: e.Kind,
		}},
	})
}

func errAssetDisposed(a *model.FixedAsset) *connect.Error {
	return finErr(connect.CodeFailedPrecondition, "finance.asset_disposed", &financeifacev1.FinanceServiceErr{
		Error: &financeifacev1.FinanceServiceErr_AssetDisposed{AssetDisposed: &financeifacev1.AssetDisposedErr{
			AssetId: a.ID, AssetName: a.Name, DisposedUnix: dayUnix(a.DisposedDate),
		}},
	})
}

func errAssetDateInvalid(value string) *connect.Error {
	return errs.Invalid("finance.asset_date_invalid", &errorifacev1.InvalidFieldErr{Field: "date", Rule: "date", Value: value})
}

func errAssetDateBeforePurchase(a *model.FixedAsset) *connect.Error {
	return finErr(connect.CodeInvalidArgument, "finance.asset_date_invalid", &financeifacev1.FinanceServiceErr{
		Error: &financeifacev1.FinanceServiceErr_AssetDateBeforePurchase{AssetDateBeforePurchase: &financeifacev1.AssetDateBeforePurchaseErr{
			Field: "date", AssetName: a.Name, PurchaseUnix: dayUnix(a.PurchaseDate),
		}},
	})
}

func errAssetResidual(cost int64) *connect.Error {
	return finErr(connect.CodeInvalidArgument, "finance.asset_residual_invalid", &financeifacev1.FinanceServiceErr{
		Error: &financeifacev1.FinanceServiceErr_AssetResidualInvalid{AssetResidualInvalid: &financeifacev1.AssetResidualInvalidErr{
			Field: "residual_value", CostAmount: cost,
		}},
	})
}

func errTaxOverpaid(period time.Time, owed, requested int64) *connect.Error {
	return finErr(connect.CodeFailedPrecondition, "finance.tax_overpaid", &financeifacev1.FinanceServiceErr{
		Error: &financeifacev1.FinanceServiceErr_TaxOverpaid{TaxOverpaid: &financeifacev1.TaxOverpaidErr{
			Field: "amount", PeriodMonthUnix: period.Unix(), OwedAmount: owed, RequestedAmount: requested,
		}},
	})
}

func errCashCountInvalid(denomination, count int64) *connect.Error {
	return finErr(connect.CodeInvalidArgument, "finance.cash_count_invalid", &financeifacev1.FinanceServiceErr{
		Error: &financeifacev1.FinanceServiceErr_CashCountInvalid{CashCountInvalid: &financeifacev1.CashCountInvalidErr{
			DenominationAmount: denomination, Count: count,
		}},
	})
}

func errCashCountMismatch(counted, actual int64) *connect.Error {
	return finErr(connect.CodeInvalidArgument, "finance.cash_count_mismatch", &financeifacev1.FinanceServiceErr{
		Error: &financeifacev1.FinanceServiceErr_CashCountMismatch{CashCountMismatch: &financeifacev1.CashCountMismatchErr{
			CountedAmount: counted, ActualAmount: actual,
		}},
	})
}

func errCashCountCashOnly(acc *model.FinancialAccount) *connect.Error {
	return finErr(connect.CodeInvalidArgument, "finance.cash_count_cash_only", &financeifacev1.FinanceServiceErr{
		Error: &financeifacev1.FinanceServiceErr_CashCountCashOnly{CashCountCashOnly: &financeifacev1.CashCountCashOnlyErr{
			AccountId: acc.ID, AccountName: acc.Name,
		}},
	})
}

func errReconcileNote(diff int64) *connect.Error {
	return finErr(connect.CodeInvalidArgument, "finance.note_required", &financeifacev1.FinanceServiceErr{
		Error: &financeifacev1.FinanceServiceErr_NoteRequired{NoteRequired: &financeifacev1.ReconcileNoteRequiredErr{
			Field: "note", DifferenceAmount: diff,
		}},
	})
}

// errRange / errRangeTooLong: GetFinanceReport's period.
func errRange() *connect.Error {
	return errs.Invalid("finance.range_invalid", &errorifacev1.InvalidFieldErr{Field: "period"})
}

func errRangeTooLong(maxDays int64) *connect.Error {
	return errs.Invalid("finance.range_too_long", &errorifacev1.InvalidFieldErr{Field: "period", Rule: "max_days", Max: maxDays})
}
