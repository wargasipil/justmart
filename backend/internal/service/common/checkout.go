package common

import (
	"context"
	"errors"
	"strconv"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// The restaurant's "Servis & pembayaran" settings (card R3): the service
// charge rate and the counter flow (Bayar dulu / Bayar nanti). Both are read
// only in a restaurant: a shop whose type changed away from restaurant keeps
// the stored rows but charges no service and has no open orders.
const (
	SettingKeyServiceChargeBP = "service_charge_bp"
	SettingKeyCounterFlow     = "counter_flow"

	// CounterFlowPayFirst = pay, then the ticket goes to the kitchen (a
	// kedai kopi). CounterFlowPayLater = send the order first, pay later
	// ("Belum bayar"). Stored as these words.
	CounterFlowPayFirst = "PAY_FIRST"
	CounterFlowPayLater = "PAY_LATER"

	// MaxServiceChargeBP caps the service charge at 100%.
	MaxServiceChargeBP int32 = 10000
)

// IsRestaurant reports whether the shop runs the restaurant pack.
func IsRestaurant(ctx context.Context, db *gorm.DB) bool {
	bt, _ := GetBussinessType(ctx, db)
	return bt == BussinessTypeRestaurant
}

// GetServiceChargeBP reads the stored service charge rate (basis points, 0 =
// none), whatever the business type. Settings screens read this.
func GetServiceChargeBP(ctx context.Context, db *gorm.DB) (int32, error) {
	v, err := getSetting(ctx, db, SettingKeyServiceChargeBP)
	if err != nil || strings.TrimSpace(v) == "" {
		return 0, err
	}
	n, perr := strconv.ParseInt(strings.TrimSpace(v), 10, 32)
	if perr != nil || n < 0 || n > int64(MaxServiceChargeBP) {
		return 0, nil
	}
	return int32(n), nil
}

// EffectiveServiceChargeBP is the rate a DRAFT sale is charged at: the stored
// rate in a restaurant, 0 in every other type.
func EffectiveServiceChargeBP(ctx context.Context, db *gorm.DB) (int32, error) {
	if !IsRestaurant(ctx, db) {
		return 0, nil
	}
	return GetServiceChargeBP(ctx, db)
}

// ServiceChargeOf resolves a rate over a base (the bill after discounts),
// half-up to whole rupiah. A non-positive base charges nothing.
func ServiceChargeOf(base int64, bp int32) int64 {
	if base <= 0 || bp <= 0 {
		return 0
	}
	return (base*int64(bp) + 5000) / 10000
}

// GetCounterFlow reads the counter flow; PAY_FIRST when unset or unknown.
func GetCounterFlow(ctx context.Context, db *gorm.DB) (string, error) {
	v, err := getSetting(ctx, db, SettingKeyCounterFlow)
	if err != nil {
		return CounterFlowPayFirst, err
	}
	if strings.TrimSpace(v) == CounterFlowPayLater {
		return CounterFlowPayLater, nil
	}
	return CounterFlowPayFirst, nil
}

// SetCheckoutSettings stores both settings. The caller validates them.
func SetCheckoutSettings(ctx context.Context, db *gorm.DB, bp int32, flow string) error {
	return db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := setSetting(ctx, tx, SettingKeyServiceChargeBP, strconv.FormatInt(int64(bp), 10)); err != nil {
			return err
		}
		return setSetting(ctx, tx, SettingKeyCounterFlow, flow)
	})
}

// OrderQueueCounter is the per-warehouse, per-day queue number counter
// (order_queue_counters; A-027 = 27).
type OrderQueueCounter struct {
	WarehouseID string `gorm:"primaryKey;column:warehouse_id"`
	Day         string `gorm:"primaryKey;column:day"`
	LastNo      int32  `gorm:"not null;default:0;column:last_no"`
}

func (OrderQueueCounter) TableName() string { return "order_queue_counters" }

// NextQueueNo hands out the next queue number of the warehouse for the
// shop-local day of now (the first order of a day is 1). Runs inside the
// caller's transaction; the counter row is the lock.
func NextQueueNo(tx *gorm.DB, warehouseID string, now time.Time) (int32, error) {
	day := now.In(time.Local).Format("2006-01-02")
	row := OrderQueueCounter{WarehouseID: warehouseID, Day: day}
	if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&row).Error; err != nil {
		return 0, err
	}
	if err := tx.Model(&OrderQueueCounter{}).
		Where("warehouse_id = ? AND day = ?", warehouseID, day).
		Update("last_no", gorm.Expr("last_no + 1")).Error; err != nil {
		return 0, err
	}
	var got OrderQueueCounter
	err := tx.Where("warehouse_id = ? AND day = ?", warehouseID, day).First(&got).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return 0, errors.New("queue counter vanished")
	}
	return got.LastNo, err
}
