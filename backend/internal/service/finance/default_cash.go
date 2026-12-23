package finance

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"gorm.io/gorm"

	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// The default cash account (v2.0.1): a shop that comes from v1.7.0 has no
// Keuangan accounts, and a sale posts only into its warehouse's takings
// account, so Kas & bank stayed empty while the shop sold. Every active
// warehouse without a cash takings account therefore gets ONE cash account,
// "Kas <warehouse>", set as its cash takings account, once: a marker in
// app_settings per warehouse records that the step ran, so an account the
// owner later archives, renames or swaps is never created again. A warehouse
// that already had a cash account is only marked. The non-cash account is
// left for the owner to pick (a bank or an e-wallet).
//
// The account starts at 0 (an OPENING_BALANCE entry of 0, like CreateAccount)
// and receives only sales completed after it exists: a sale's account is
// resolved when its event is written (common.TakingsAccount), and the boot
// runs this step after the event catch-up (internal/catchup), so neither the
// shop's history nor the catch-up of an older build's sales lands in it.

// DefaultCashSettingPrefix + warehouse id is the app_settings key of the
// per-warehouse marker. Its value is the id of the account this step created,
// or DefaultCashKept when the warehouse already had a cash account.
const (
	DefaultCashSettingPrefix = "finance.default_cash_account."
	DefaultCashKept          = "kept"
)

// DefaultCashName is the name a warehouse's default cash account gets before
// a clash is resolved.
func DefaultCashName(warehouseName string) string {
	return "Kas " + strings.TrimSpace(warehouseName)
}

// DefaultCashMarker reads a warehouse's marker: "" = the step has not run for
// it yet.
func DefaultCashMarker(ctx context.Context, db *gorm.DB, warehouseID string) (string, error) {
	return common.GetSettingValue(ctx, db, DefaultCashSettingPrefix+warehouseID)
}

// EnsureDefaultCashAccount runs the step for one warehouse inside tx: it
// returns the account it created ("" when it created none). actorID is the
// user the account is recorded as created by (financial_accounts.created_by
// references users). An inactive warehouse is left alone and unmarked.
func EnsureDefaultCashAccount(ctx context.Context, tx *gorm.DB, warehouseID, actorID string) (string, error) {
	marker, err := DefaultCashMarker(ctx, tx, warehouseID)
	if err != nil || marker != "" {
		return "", err
	}
	var w model.Warehouse
	if err := common.RowLock(tx).Where("id = ?", warehouseID).First(&w).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return "", nil
		}
		return "", err
	}
	if !w.Active {
		return "", nil
	}
	if common.Deref(w.CashAccountID) != "" {
		return "", common.SetSettingValue(ctx, tx, DefaultCashSettingPrefix+w.ID, DefaultCashKept)
	}
	name, err := freeAccountName(tx, DefaultCashName(w.Name))
	if err != nil {
		return "", err
	}
	acc := model.FinancialAccount{Type: typeCash, Name: name, Status: statusActive, CreatedBy: actorID}
	if err := tx.Create(&acc).Error; err != nil {
		return "", err
	}
	// Opened today at 0; a day inside a closed period (Tutup buku) books on
	// the first open day instead, as an event posting does.
	at := time.Now()
	if openFrom, err := common.BooksOpenFrom(tx); err != nil {
		return "", err
	} else if !openFrom.IsZero() && at.Before(openFrom) {
		at = openFrom
	}
	if _, err := post(tx, &acc, entryArgs{Kind: kindOpening, Amount: 0, OccurredAt: at, ActorID: actorID}); err != nil {
		return "", err
	}
	if err := tx.Model(&model.Warehouse{}).Where("id = ?", w.ID).Updates(map[string]any{
		"cash_account_id": acc.ID,
		"updated_at":      time.Now(),
	}).Error; err != nil {
		return "", err
	}
	return acc.ID, common.SetSettingValue(ctx, tx, DefaultCashSettingPrefix+w.ID, acc.ID)
}

// freeAccountName is base, or base followed by the first free number from 2
// ("Kas Toko 2"), compared case-insensitively with every account, archived
// ones included (the unique name rule).
func freeAccountName(tx *gorm.DB, base string) (string, error) {
	for n := 1; n < 1000; n++ {
		name := base
		if n > 1 {
			name = fmt.Sprintf("%s %d", base, n)
		}
		taken, err := common.ExistsBy(tx, &model.FinancialAccount{}, "LOWER(name) = LOWER(?)", name)
		if err != nil {
			return "", err
		}
		if !taken {
			return name, nil
		}
	}
	return "", fmt.Errorf("finance: no free account name for %q", base)
}

// EnsureDefaultCashAccounts runs the step for every active warehouse, one
// transaction each (the boot, after the event catch-up). The accounts are
// recorded as created by the shop's first owner; with no owner yet nothing is
// done and the next boot tries again. It returns the accounts it created.
func EnsureDefaultCashAccounts(ctx context.Context, db *gorm.DB) ([]string, error) {
	db = db.WithContext(ctx)
	var owners []model.User
	if err := db.Select("id").Where("role = ? AND active = ?", "OWNER", true).
		Order("created_at, id").Limit(1).Find(&owners).Error; err != nil {
		return nil, err
	}
	if len(owners) == 0 {
		slog.Warn("no owner yet: the default cash accounts are made on a later boot")
		return nil, nil
	}
	var ids []string
	if err := db.Model(&model.Warehouse{}).Where("active = ?", true).Order("created_at, id").Pluck("id", &ids).Error; err != nil {
		return nil, err
	}
	var created []string
	for _, id := range ids {
		var acc string
		if err := db.Transaction(func(tx *gorm.DB) error {
			var err error
			acc, err = EnsureDefaultCashAccount(ctx, tx, id, owners[0].ID)
			return err
		}); err != nil {
			return created, fmt.Errorf("default cash account for warehouse %s: %w", id, err)
		}
		if acc != "" {
			created = append(created, acc)
		}
	}
	return created, nil
}

// defaultCashAccounts maps warehouse id -> the account the step created for
// it, for the given warehouses (one query; "kept" markers are left out).
func defaultCashAccounts(tx *gorm.DB, warehouseIDs []string) (map[string]string, error) {
	out := map[string]string{}
	if len(warehouseIDs) == 0 {
		return out, nil
	}
	keys := make([]string, len(warehouseIDs))
	for i, id := range warehouseIDs {
		keys[i] = DefaultCashSettingPrefix + id
	}
	var rows []model.AppSetting
	if err := tx.Where("key IN ?", keys).Find(&rows).Error; err != nil {
		return nil, err
	}
	for _, r := range rows {
		if r.Value != "" && r.Value != DefaultCashKept {
			out[strings.TrimPrefix(r.Key, DefaultCashSettingPrefix)] = r.Value
		}
	}
	return out, nil
}
