package metric

import (
	"fmt"
	"time"

	"gorm.io/gorm"

	metricifacev1 "github.com/justmart/backend/gen/metric_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// DayLayout is a local calendar day as every metric key and date filter writes it.
const DayLayout = "2006-01-02"

// MaxRangeDays is how long a date range may be, both days counted: 366, so a leap year fits. A ranking reads every
// daily row in its range, so a range without a ceiling gets slower every day the shop runs.
const MaxRangeDays = 366

// IsTimeGroup reports whether rows of group g are periods.
func IsTimeGroup(g metricifacev1.GroupType) bool {
	switch g {
	case metricifacev1.GroupType_GROUP_TYPE_DAILY, metricifacev1.GroupType_GROUP_TYPE_WEEKLY,
		metricifacev1.GroupType_GROUP_TYPE_MONTHLY, metricifacev1.GroupType_GROUP_TYPE_YEARLY:
		return true
	default:
		return false
	}
}

// IsIDGroup reports whether rows of group g are entities keyed by id.
func IsIDGroup(g metricifacev1.GroupType) bool {
	switch g {
	case metricifacev1.GroupType_GROUP_TYPE_PRODUCT, metricifacev1.GroupType_GROUP_TYPE_USER,
		metricifacev1.GroupType_GROUP_TYPE_CUSTOMER, metricifacev1.GroupType_GROUP_TYPE_ACCOUNT:
		return true
	default:
		return false
	}
}

// parseDay reads a YYYY-MM-DD calendar day. Day arithmetic runs in UTC: a calendar day carries no zone, and UTC has no
// daylight saving to skip or repeat an hour.
func parseDay(s string) (time.Time, error) {
	d, err := time.Parse(DayLayout, s)
	if err != nil || d.Format(DayLayout) != s {
		return time.Time{}, fmt.Errorf("%q is not a day (YYYY-MM-DD)", s)
	}
	return d, nil
}

// bucketStart is the first day of the period of group g holding day d. A week starts on Monday.
func bucketStart(g metricifacev1.GroupType, d time.Time) time.Time {
	switch g {
	case metricifacev1.GroupType_GROUP_TYPE_WEEKLY:
		back := (int(d.Weekday()) + 6) % 7 // Monday 0 ... Sunday 6
		return d.AddDate(0, 0, -back)
	case metricifacev1.GroupType_GROUP_TYPE_MONTHLY:
		return time.Date(d.Year(), d.Month(), 1, 0, 0, 0, 0, time.UTC)
	case metricifacev1.GroupType_GROUP_TYPE_YEARLY:
		return time.Date(d.Year(), time.January, 1, 0, 0, 0, 0, time.UTC)
	default:
		return d
	}
}

func bucketNext(g metricifacev1.GroupType, d time.Time) time.Time {
	switch g {
	case metricifacev1.GroupType_GROUP_TYPE_WEEKLY:
		return d.AddDate(0, 0, 7)
	case metricifacev1.GroupType_GROUP_TYPE_MONTHLY:
		return d.AddDate(0, 1, 0)
	case metricifacev1.GroupType_GROUP_TYPE_YEARLY:
		return d.AddDate(1, 0, 0)
	default:
		return d.AddDate(0, 0, 1)
	}
}

// BucketKey is the key of the period of time group g holding day: its first day.
func BucketKey(g metricifacev1.GroupType, day string) (string, error) {
	if !IsTimeGroup(g) {
		return "", fmt.Errorf("metric: %s is not a time group", g)
	}
	d, err := parseDay(day)
	if err != nil {
		return "", fmt.Errorf("metric: %w", err)
	}
	return bucketStart(g, d).Format(DayLayout), nil
}

// Buckets lists, oldest first, the key of every period of time group g that overlaps dateMin..dateMax (both
// inclusive). The first may start before dateMin: a week or month cut by the range is still one row.
func Buckets(g metricifacev1.GroupType, dateMin, dateMax string) ([]string, error) {
	if !IsTimeGroup(g) {
		return nil, fmt.Errorf("metric: %s is not a time group", g)
	}
	from, err := parseDay(dateMin)
	if err != nil {
		return nil, fmt.Errorf("metric: %w", err)
	}
	to, err := parseDay(dateMax)
	if err != nil {
		return nil, fmt.Errorf("metric: %w", err)
	}
	var out []string
	for cur := bucketStart(g, from); !cur.After(to); cur = bucketNext(g, cur) {
		out = append(out, cur.Format(DayLayout))
	}
	return out, nil
}

// BucketExpr is the SQL for the bucket key (YYYY-MM-DD text) of a report table's day column under time group g. The
// column is a DATE holding a plain local calendar day; report tables write it as YYYY-MM-DD, never as a timestamp, so
// no zone shifts it.
func BucketExpr(db *gorm.DB, g metricifacev1.GroupType, col string) string {
	if common.IsSQLite(db) {
		switch g {
		case metricifacev1.GroupType_GROUP_TYPE_WEEKLY:
			// The Monday on or before the day: back six days, then forward to the next Monday.
			return fmt.Sprintf("date(%s, '-6 days', 'weekday 1')", col)
		case metricifacev1.GroupType_GROUP_TYPE_MONTHLY:
			return fmt.Sprintf("strftime('%%Y-%%m-01', %s)", col)
		case metricifacev1.GroupType_GROUP_TYPE_YEARLY:
			return fmt.Sprintf("strftime('%%Y-01-01', %s)", col)
		default:
			return fmt.Sprintf("strftime('%%Y-%%m-%%d', %s)", col)
		}
	}
	// Cast to a zone-less timestamp first: date_trunc on a bare DATE resolves to the timestamptz overload and truncates
	// in the session's zone. date_trunc('week') starts on Monday (ISO).
	switch g {
	case metricifacev1.GroupType_GROUP_TYPE_WEEKLY:
		return fmt.Sprintf("to_char(date_trunc('week', (%s)::timestamp), 'YYYY-MM-DD')", col)
	case metricifacev1.GroupType_GROUP_TYPE_MONTHLY:
		return fmt.Sprintf("to_char(date_trunc('month', (%s)::timestamp), 'YYYY-MM-DD')", col)
	case metricifacev1.GroupType_GROUP_TYPE_YEARLY:
		return fmt.Sprintf("to_char(date_trunc('year', (%s)::timestamp), 'YYYY-MM-DD')", col)
	default:
		return fmt.Sprintf("to_char((%s)::timestamp, 'YYYY-MM-DD')", col)
	}
}

// BucketLastDay is the last day of the period of time group g keyed by key (its first day).
func BucketLastDay(g metricifacev1.GroupType, key string) (string, error) {
	if !IsTimeGroup(g) {
		return "", fmt.Errorf("metric: %s is not a time group", g)
	}
	d, err := parseDay(key)
	if err != nil {
		return "", fmt.Errorf("metric: %w", err)
	}
	return bucketNext(g, bucketStart(g, d)).AddDate(0, 0, -1).Format(DayLayout), nil
}

// AddDays is day moved by n calendar days.
func AddDays(day string, n int) (string, error) {
	d, err := parseDay(day)
	if err != nil {
		return "", fmt.Errorf("metric: %w", err)
	}
	return d.AddDate(0, 0, n).Format(DayLayout), nil
}

// LocalDay is the local calendar day holding t: its key and its [start, end) instants.
func LocalDay(t time.Time) (string, time.Time, time.Time) {
	l := t.In(time.Local)
	start := time.Date(l.Year(), l.Month(), l.Day(), 0, 0, 0, 0, time.Local)
	return start.Format(DayLayout), start, start.AddDate(0, 0, 1)
}

// Today is the local calendar day now.
func Today() string { return time.Now().In(time.Local).Format(DayLayout) }
