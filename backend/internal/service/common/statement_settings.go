package common

import (
	"context"

	"gorm.io/gorm"
)

// Settings of the financial statements (SAK EMKM reports, F6c), stored in
// app_settings like every other shop-wide setting. Read and written only by
// the statement package; listed here so every app_settings key lives in this
// package.
const (
	SettingKeyPphFinalEnabled      = "pph_final_enabled"       // "1" = on
	SettingKeyPphFinalRateBP       = "pph_final_rate_bp"       // basis points, default 50 (0.5%)
	SettingKeyPphFinalStartMonth   = "pph_final_start_month"   // "YYYY-MM"
	SettingKeyPphFinalFreeTurnover = "pph_final_free_turnover" // rupiah per calendar year
	SettingKeyStatementNpwp        = "statement_npwp"
	SettingKeyStatementAddress     = "statement_address"
	SettingKeyStatementSignerName  = "statement_signer_name"
	SettingKeyStatementSignerTitle = "statement_signer_title"
	SettingKeyStatementCalkGeneral = "statement_calk_general"
)

// GetSettingValue reads one app_settings value ("" when absent).
func GetSettingValue(ctx context.Context, db *gorm.DB, key string) (string, error) {
	return getSetting(ctx, db, key)
}

// SetSettingValue upserts one app_settings value.
func SetSettingValue(ctx context.Context, db *gorm.DB, key, value string) error {
	return setSetting(ctx, db, key, value)
}
