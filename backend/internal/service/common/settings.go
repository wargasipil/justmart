package common

import (
	"context"
	"errors"
	"strconv"
	"strings"
	"sync"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/justmart/backend/internal/model"
)

const (
	SettingKeyLowStockThreshold = "low_stock_threshold"
	DefaultLowStockThreshold    = int32(10)

	// SettingKeyRefundWindowDays stores the maximum number of days after
	// completion during which a sale may be refunded. 0 = unlimited (no time
	// limit). Default 7 when no row exists yet.
	SettingKeyRefundWindowDays = "refund_window_days"
	DefaultRefundWindowDays    = int32(7)

	// SettingKeyBussinessType stores the shop's business type as the stringified
	// BussinessType enum value (e.g. "1"). 0 (UNSPECIFIED) when unset.
	SettingKeyBussinessType = "business_type"

	// SettingKeyAppTitle stores the shop/app title shown in the browser tab, the
	// sidebar brand and the login screen. Empty (or absent) means "use the
	// built-in brand for the active business mode".
	SettingKeyAppTitle = "app_title"

	// Default print target (connector mode): which connector device + printer
	// SaleService.PrintReceipt uses when the request carries no explicit target.
	SettingKeyPrintConnectorDevice  = "print_connector_device"
	SettingKeyPrintConnectorPrinter = "print_connector_printer"

	// Printed-receipt header (shop name/address) + footer (closing lines), stored
	// as multi-line strings (one receipt line per text line). Seeded at boot from
	// config.yaml printer.header/footer; editable in Settings ▸ Printing.
	SettingKeyReceiptHeader = "receipt_header"
	SettingKeyReceiptFooter = "receipt_footer"

	// Receipt paper width in characters per line (32 = 58mm paper, 48 = 80mm).
	// Seeded at boot from config.yaml printer.width; editable in Settings ▸
	// Printing. Defaults to 32 when unset/invalid.
	SettingKeyReceiptWidth = "receipt_width"
	DefaultReceiptWidth    = int32(32)

	// SettingKeyUpdatePrevVersion records the version being REPLACED when an
	// update (or revert) is staged — the running exe becomes justmart.exe.bak on
	// the next launcher swap, so this labels the rollback target. Best-effort.
	SettingKeyUpdatePrevVersion = "update_prev_version"

	// Business-type enum values, mirroring settings_iface.v1.BussinessType
	// (kept as plain ints so this package stays free of a gen import).
	BussinessTypeUnspecified  int32 = 0
	BussinessTypePharmacyShop int32 = 1
	BussinessTypeRetail       int32 = 2
	BussinessTypeRestaurant   int32 = 3
)

// IsPharmacyMode reports whether the shop's configured business type is the
// pharmacy/apotek mode. Pharmacy-only behavior (e.g. POS prescription
// enforcement) keys off this so it's a no-op in retail mode.
func IsPharmacyMode(ctx context.Context, db *gorm.DB) (bool, error) {
	bt, err := GetBussinessType(ctx, db)
	if err != nil {
		return false, err
	}
	return bt == BussinessTypePharmacyShop, nil
}

// businessTypes holds the business type of each opened database, keyed by the
// connection pool (Config.ConnPool) every session and transaction of one
// gorm.Open shares (gorm copies the Config struct per Session, so the *Config
// pointer is not a stable key; the pool inside it is). The type
// comes from config.yaml (business.type, bound once at boot by
// internal/business), never from the database: Pengaturan has no mode switch
// any more. Keying it per opened DB rather than one process global keeps the
// unit tests (one throwaway DB each, run in parallel) and the e2e harness
// (several shops in one process) apart.
var businessTypes sync.Map // gorm.ConnPool -> int32

// BindBusinessType records the business type the shop on this DB runs. Called
// once at boot from the configured type; tests call it through
// SetBussinessType.
func BindBusinessType(db *gorm.DB, t int32) {
	businessTypes.Store(db.Config.ConnPool, t)
}

// GetBussinessType returns the shop's business type as the BussinessType enum's
// integer value (config business.type, bound at boot), 0 (UNSPECIFIED, behaves
// as retail) when nothing was bound. The error return is kept for the callers
// written when this read the database. Returns int32 (not the gen enum) to
// keep this package free of a gen import; callers cast to the proto enum.
func GetBussinessType(_ context.Context, db *gorm.DB) (int32, error) {
	if v, ok := businessTypes.Load(db.Config.ConnPool); ok {
		return v.(int32), nil
	}
	return BussinessTypeUnspecified, nil
}

// SetBussinessType binds the business type for this DB (the shop's config, in
// a test). It no longer writes app_settings: the stored row is only read once,
// by LegacyStoredBusinessType, to migrate an old shop into config.yaml.
func SetBussinessType(_ context.Context, db *gorm.DB, t int32) error {
	BindBusinessType(db, t)
	return nil
}

// LegacyStoredBusinessType reads the business mode an older build stored in
// app_settings (when Pengaturan still had the switch). Only the boot-time
// migration into config.yaml reads it; 0 when the row is absent or invalid.
func LegacyStoredBusinessType(ctx context.Context, db *gorm.DB) (int32, error) {
	var row model.AppSetting
	err := db.WithContext(ctx).Where("key = ?", SettingKeyBussinessType).First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	n, perr := strconv.ParseInt(strings.TrimSpace(row.Value), 10, 32)
	if perr != nil {
		return 0, nil
	}
	return int32(n), nil
}

// StoreLegacyBusinessType writes the old app_settings row. Only tests use it,
// to stage a database written by a build that predates config business.type.
func StoreLegacyBusinessType(ctx context.Context, db *gorm.DB, t int32) error {
	return setSetting(ctx, db, SettingKeyBussinessType, strconv.FormatInt(int64(t), 10))
}

// GetAppTitle returns the configured shop/app title ("" when unset — callers
// fall back to the built-in brand for the active business mode). Read by the
// public GetBranding RPC so the login screen + tab title brand correctly.
func GetAppTitle(ctx context.Context, db *gorm.DB) (string, error) {
	return getSetting(ctx, db, SettingKeyAppTitle)
}

// SetAppTitle persists the shop/app title. The value is trimmed; an empty string
// clears the override.
func SetAppTitle(ctx context.Context, db *gorm.DB, title string) error {
	return setSetting(ctx, db, SettingKeyAppTitle, strings.TrimSpace(title))
}

// GetPrintTarget returns the saved default print connector device + printer
// ("" each when unset). Read by SaleService.PrintReceipt + SettingsService.
func GetPrintTarget(ctx context.Context, db *gorm.DB) (deviceID, printerName string, err error) {
	deviceID, err = getSetting(ctx, db, SettingKeyPrintConnectorDevice)
	if err != nil {
		return "", "", err
	}
	printerName, err = getSetting(ctx, db, SettingKeyPrintConnectorPrinter)
	if err != nil {
		return "", "", err
	}
	return deviceID, printerName, nil
}

// SetPrintTarget persists the default print connector device + printer.
func SetPrintTarget(ctx context.Context, db *gorm.DB, deviceID, printerName string) error {
	if err := setSetting(ctx, db, SettingKeyPrintConnectorDevice, deviceID); err != nil {
		return err
	}
	return setSetting(ctx, db, SettingKeyPrintConnectorPrinter, printerName)
}

// GetReceiptText returns the stored receipt header + footer (multi-line strings,
// "" when unset). The boot seed populates them from config defaults, so a booted
// server returns the effective values.
func GetReceiptText(ctx context.Context, db *gorm.DB) (header, footer string, err error) {
	header, err = getSetting(ctx, db, SettingKeyReceiptHeader)
	if err != nil {
		return "", "", err
	}
	footer, err = getSetting(ctx, db, SettingKeyReceiptFooter)
	if err != nil {
		return "", "", err
	}
	return header, footer, nil
}

// SetReceiptText persists the receipt header + footer (multi-line strings).
func SetReceiptText(ctx context.Context, db *gorm.DB, header, footer string) error {
	if err := setSetting(ctx, db, SettingKeyReceiptHeader, header); err != nil {
		return err
	}
	return setSetting(ctx, db, SettingKeyReceiptFooter, footer)
}

// GetReceiptWidth returns the configured receipt paper width (chars per line),
// falling back to DefaultReceiptWidth (32) when unset or invalid. Read by
// SaleService.PrintReceipt and SettingsService.GetReceiptSettings.
func GetReceiptWidth(ctx context.Context, db *gorm.DB) (int32, error) {
	v, err := getSetting(ctx, db, SettingKeyReceiptWidth)
	if err != nil {
		return 0, err
	}
	n, perr := strconv.ParseInt(strings.TrimSpace(v), 10, 32)
	if perr != nil || n <= 0 {
		return DefaultReceiptWidth, nil
	}
	return int32(n), nil
}

// SetReceiptWidth persists the receipt paper width (chars per line). Values <= 0
// are coerced to DefaultReceiptWidth so a bad input can't produce an empty line.
func SetReceiptWidth(ctx context.Context, db *gorm.DB, width int32) error {
	if width <= 0 {
		width = DefaultReceiptWidth
	}
	return setSetting(ctx, db, SettingKeyReceiptWidth, strconv.FormatInt(int64(width), 10))
}

// SeedReceiptWidth writes the config-derived paper width into app_settings ONLY
// when no row exists yet (mirrors SeedReceiptDefaults), so a config.yaml-based
// shop keeps its width and a later edit is never overwritten on reboot. A
// non-positive config width seeds the default.
func SeedReceiptWidth(ctx context.Context, db *gorm.DB, width int) error {
	w := int32(width)
	if w <= 0 {
		w = DefaultReceiptWidth
	}
	return seedIfAbsent(ctx, db, SettingKeyReceiptWidth, strconv.FormatInt(int64(w), 10))
}

// ReceiptLines splits a stored multi-line header/footer string into receipt
// lines: normalizes CRLF, trims leading/trailing blank lines, keeps interior
// ones. Empty input → no lines.
func ReceiptLines(s string) []string {
	s = strings.ReplaceAll(s, "\r\n", "\n")
	s = strings.Trim(s, "\n")
	if s == "" {
		return nil
	}
	return strings.Split(s, "\n")
}

// SeedReceiptDefaults writes the config-derived header/footer into app_settings
// ONLY when no row exists yet — so an existing config.yaml-based shop keeps its
// header on first boot, and a user's later edit (incl. clearing it) is never
// overwritten on subsequent boots.
func SeedReceiptDefaults(ctx context.Context, db *gorm.DB, defHeader, defFooter []string) error {
	if err := seedIfAbsent(ctx, db, SettingKeyReceiptHeader, strings.Join(defHeader, "\n")); err != nil {
		return err
	}
	return seedIfAbsent(ctx, db, SettingKeyReceiptFooter, strings.Join(defFooter, "\n"))
}

func seedIfAbsent(ctx context.Context, db *gorm.DB, key, value string) error {
	var row model.AppSetting
	err := db.WithContext(ctx).Where("key = ?", key).First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return setSetting(ctx, db, key, value)
	}
	return err
}

// getSetting reads a single app_settings value ("" when the row is absent).
func getSetting(ctx context.Context, db *gorm.DB, key string) (string, error) {
	var row model.AppSetting
	err := db.WithContext(ctx).Where("key = ?", key).First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	return row.Value, nil
}

// setSetting upserts a single app_settings key/value.
func setSetting(ctx context.Context, db *gorm.DB, key, value string) error {
	row := model.AppSetting{Key: key, Value: value, UpdatedAt: time.Now()}
	return db.WithContext(ctx).
		Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "key"}},
			DoUpdates: clause.AssignmentColumns([]string{"value", "updated_at"}),
		}).Create(&row).Error
}

// GetUpdatePrevVersion returns the version recorded as the rollback target (the
// version justmart.exe.bak holds), "" when none was recorded. Best-effort label
// for the Settings ▸ Updates "Revert" action.
func GetUpdatePrevVersion(ctx context.Context, db *gorm.DB) (string, error) {
	return getSetting(ctx, db, SettingKeyUpdatePrevVersion)
}

// SetUpdatePrevVersion records the version being replaced when an update/revert
// is staged. Called best-effort after a successful stage.
func SetUpdatePrevVersion(ctx context.Context, db *gorm.DB, version string) error {
	return setSetting(ctx, db, SettingKeyUpdatePrevVersion, version)
}

// GetLowStockThreshold reads the current low-stock threshold from app_settings,
// returning the default (10) when no row exists or the stored value is invalid.
// Shared by SettingsService and ProductService.ListLowStock.
func GetLowStockThreshold(ctx context.Context, db *gorm.DB) (int32, error) {
	var row model.AppSetting
	err := db.WithContext(ctx).Where("key = ?", SettingKeyLowStockThreshold).First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return DefaultLowStockThreshold, nil
	}
	if err != nil {
		return 0, err
	}
	n, perr := strconv.ParseInt(row.Value, 10, 32)
	if perr != nil {
		return DefaultLowStockThreshold, nil
	}
	return int32(n), nil
}

// GetRefundWindowDays reads the configured refund window from app_settings,
// returning the default (7) when no row exists or the stored value is invalid.
// 0 means unlimited (no time limit on refunds). Shared by SettingsService and
// SaleService.RefundSale.
func GetRefundWindowDays(ctx context.Context, db *gorm.DB) (int32, error) {
	var row model.AppSetting
	err := db.WithContext(ctx).Where("key = ?", SettingKeyRefundWindowDays).First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return DefaultRefundWindowDays, nil
	}
	if err != nil {
		return 0, err
	}
	n, perr := strconv.ParseInt(row.Value, 10, 32)
	if perr != nil {
		return DefaultRefundWindowDays, nil
	}
	return int32(n), nil
}

// SetRefundWindowDays persists the refund window (days). 0 means unlimited.
func SetRefundWindowDays(ctx context.Context, db *gorm.DB, days int32) error {
	return setSetting(ctx, db, SettingKeyRefundWindowDays, strconv.FormatInt(int64(days), 10))
}

// SettingKeyRequirePrescription stores the pharmacy POS prescription gate
// ("Wajib scan resep" in Settings ▸ General): "1" on, "0" off. Absent = on,
// which is how every shop worked before the switch existed.
const SettingKeyRequirePrescription = "require_prescription"

// GetRequirePrescription reads the prescription gate; true when no row exists
// or the stored value is not "0". Shared by SettingsService and the sale Rx gate.
func GetRequirePrescription(ctx context.Context, db *gorm.DB) (bool, error) {
	var row model.AppSetting
	err := db.WithContext(ctx).Where("key = ?", SettingKeyRequirePrescription).First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return true, nil
	}
	if err != nil {
		return false, err
	}
	return strings.TrimSpace(row.Value) != "0", nil
}

// SetRequirePrescription persists the prescription gate.
func SetRequirePrescription(ctx context.Context, db *gorm.DB, on bool) error {
	v := "0"
	if on {
		v = "1"
	}
	return setSetting(ctx, db, SettingKeyRequirePrescription, v)
}
