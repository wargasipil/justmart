package metric

import (
	"context"
	"errors"
	"fmt"
	"time"

	"gorm.io/gorm"

	"github.com/justmart/backend/internal/service/common"
)

// DayArg is the SQL placeholder for a YYYY-MM-DD argument compared with a report table's DATE `day` column. Postgres
// needs the cast (a bare text parameter does not compare with a date); SQLite stores the day as that same text and
// must not cast it (CAST(... AS DATE) there yields a number).
func DayArg(db *gorm.DB) string {
	if common.IsSQLite(db) {
		return "?"
	}
	return "CAST(? AS DATE)"
}

// DayValue wraps a YYYY-MM-DD text SQL expression for INSERT into a DATE `day` column.
func DayValue(db *gorm.DB, expr string) string {
	if common.IsSQLite(db) {
		return expr
	}
	return "CAST(" + expr + " AS DATE)"
}

// reportBuild is one analytic_report_builds row.
type reportBuild struct {
	Name    string    `gorm:"primaryKey"`
	Version int       `gorm:"not null"`
	BuiltAt time.Time `gorm:"not null"`
}

func (reportBuild) TableName() string { return "analytic_report_builds" }

// EnsureBuilt rebuilds report name from the operational tables when it has never been built, or was built by an older
// version of its logic. Call it at boot, before the event bus starts: the rebuild and its marker commit together, so
// a crash halfway leaves the report to be rebuilt on the next boot.
func EnsureBuilt(ctx context.Context, db *gorm.DB, name string, version int, rebuild func(tx *gorm.DB) error) (bool, error) {
	var current reportBuild
	err := db.WithContext(ctx).Where("name = ?", name).First(&current).Error
	switch {
	case err == nil && current.Version == version:
		return false, nil
	case err != nil && !errors.Is(err, gorm.ErrRecordNotFound):
		return false, fmt.Errorf("metric: read %s build: %w", name, err)
	}
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := rebuild(tx); err != nil {
			return err
		}
		if err := tx.Where("name = ?", name).Delete(&reportBuild{}).Error; err != nil {
			return err
		}
		return tx.Create(&reportBuild{Name: name, Version: version, BuiltAt: time.Now()}).Error
	})
	if err != nil {
		return false, fmt.Errorf("metric: rebuild %s: %w", name, err)
	}
	return true, nil
}
