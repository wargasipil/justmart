package common

import (
	"errors"

	"gorm.io/gorm"

	"github.com/justmart/backend/internal/model"
)

// TakingsAccount is the Keuangan account a warehouse's sales of paymentSource
// (CASH / NON_CASH) land in, or "" when that warehouse has none set up (the
// sale then posts nothing). Read inside the caller's transaction (tx), so on
// SQLite it never waits on the single pooled connection.
func TakingsAccount(tx *gorm.DB, warehouseID, paymentSource string) (string, error) {
	if warehouseID == "" {
		return "", nil
	}
	var w model.Warehouse
	err := tx.Select("id, cash_account_id, non_cash_account_id").Where("id = ?", warehouseID).First(&w).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	switch paymentSource {
	case PaymentCash:
		return Deref(w.CashAccountID), nil
	case PaymentNonCash:
		return Deref(w.NonCashAccountID), nil
	}
	return "", nil
}
