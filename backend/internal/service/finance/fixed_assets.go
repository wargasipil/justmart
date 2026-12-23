package finance

import (
	"errors"
	"strings"
	"time"
	"unicode/utf8"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"gorm.io/gorm"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/statement"
)

// Fixed assets (aset tetap). The register row holds the facts; depreciation
// is computed from them by statement.Depreciation (straight-line, monthly).
// Buying one from an account posts a FIXED_ASSET entry (-cost) dated at the
// purchase date's midnight; disposing of one for money posts a FIXED_ASSET
// entry (+amount) at the disposal date's midnight. Both dates are refused in
// the future and inside the closed period, so a closed statement never moves.

const maxAssetText = 500

func loadAsset(tx *gorm.DB, id string) (*model.FixedAsset, error) {
	// Not a UUID = no such asset (Postgres would reject the comparison itself).
	if _, err := uuid.Parse(strings.TrimSpace(id)); err != nil {
		return nil, errAssetNotFound(id)
	}
	var a model.FixedAsset
	if err := tx.Where("id = ?", id).First(&a).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, errAssetNotFound(id)
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &a, nil
}

// assetDate parses a register date: a real day, not in the future.
func (s *FinanceService) assetDate(v string) (time.Time, string, error) {
	v = strings.TrimSpace(v)
	d, err := statement.LocalDate(v)
	if err != nil {
		return time.Time{}, "", errAssetDateInvalid(v)
	}
	if d.After(s.now()) {
		return time.Time{}, "", errDateInFuture(d.Unix())
	}
	return d, d.Format(statement.DateLayout), nil
}

// assetTerms checks the editable depreciation terms against the cost.
func assetTerms(name string, cost int64, life int32, residual int64) error {
	if strings.TrimSpace(name) == "" {
		return errs.Required("finance.asset_name_required", "name")
	}
	if utf8.RuneCountInString(name) > maxAssetText {
		return errs.Invalid("finance.asset_name_required", &errorifacev1.InvalidFieldErr{Field: "name", Rule: "max_len", Max: maxAssetText})
	}
	if cost <= 0 {
		return errAmount("cost", 1)
	}
	if life <= 0 || life > 1200 {
		return errs.Invalid("finance.asset_life_invalid", &errorifacev1.InvalidFieldErr{Field: "useful_life_months", Rule: "range", Min: 1, Max: 1200})
	}
	if residual < 0 || residual >= cost {
		return errAssetResidual(cost)
	}
	return nil
}

// asOf turns a request's as_of (0 = now) into an instant.
func (s *FinanceService) asOf(unixSec int64) time.Time {
	if unixSec <= 0 {
		return s.now()
	}
	return time.Unix(unixSec, 0)
}

func fixedAssetToProto(a *model.FixedAsset, at time.Time) *financeifacev1.FixedAsset {
	d := statement.ScheduleOf(a)
	acc := d.AccumulatedAt(at)
	book := a.Cost - acc
	if !d.InUseAt(at) {
		book = 0
		if !d.Purchase.Before(at) {
			acc = 0
		}
	}
	return &financeifacev1.FixedAsset{
		Id:                      a.ID,
		Name:                    a.Name,
		Category:                a.Category,
		PurchaseDate:            a.PurchaseDate,
		Cost:                    a.Cost,
		UsefulLifeMonths:        a.UsefulLifeMonths,
		ResidualValue:           a.ResidualValue,
		DisposedDate:            a.DisposedDate,
		DisposalAmount:          a.DisposalAmount,
		AccountId:               common.Deref(a.AccountID),
		EntryId:                 common.Deref(a.EntryID),
		DisposalAccountId:       common.Deref(a.DisposalAccountID),
		Note:                    a.Note,
		MonthlyDepreciation:     d.Monthly(),
		AccumulatedDepreciation: acc,
		BookValue:               book,
		CreatedAt:               a.CreatedAt.Unix(),
		UpdatedAt:               a.UpdatedAt.Unix(),
	}
}
