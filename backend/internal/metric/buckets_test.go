package metric

import (
	"testing"

	"github.com/stretchr/testify/require"

	metricifacev1 "github.com/justmart/backend/gen/metric_iface/v1"
	"github.com/justmart/backend/internal/service/servicetest"
)

var (
	weeklyG  = metricifacev1.GroupType_GROUP_TYPE_WEEKLY
	monthlyG = metricifacev1.GroupType_GROUP_TYPE_MONTHLY
	yearlyG  = metricifacev1.GroupType_GROUP_TYPE_YEARLY
)

func TestBucketKey(t *testing.T) {
	t.Parallel()
	cases := []struct {
		group     metricifacev1.GroupType
		day, want string
	}{
		{dailyG, "2026-12-06", "2026-12-06"},
		{weeklyG, "2026-11-30", "2026-11-30"}, // a Monday starts its own week
		{weeklyG, "2026-12-06", "2026-11-30"}, // a Sunday ends the week begun the Monday before
		{weeklyG, "2027-01-01", "2026-12-28"}, // a week crosses the year
		{monthlyG, "2026-12-31", "2026-12-01"},
		{yearlyG, "2024-02-29", "2024-01-01"},
	}
	for _, tc := range cases {
		got, err := BucketKey(tc.group, tc.day)
		require.NoError(t, err)
		require.Equal(t, tc.want, got, "%s %s", tc.group, tc.day)
	}
	_, err := BucketKey(userG, "2026-12-06")
	require.ErrorContains(t, err, "not a time group")
	_, err = BucketKey(dailyG, "06-12-2026")
	require.ErrorContains(t, err, "not a day")
}

func TestBuckets_ListsEveryPeriodTheRangeTouches(t *testing.T) {
	t.Parallel()
	got, err := Buckets(weeklyG, "2026-12-02", "2026-12-15")
	require.NoError(t, err)
	require.Equal(t, []string{"2026-11-30", "2026-12-07", "2026-12-14"}, got)

	got, err = Buckets(monthlyG, "2026-11-15", "2027-01-01")
	require.NoError(t, err)
	require.Equal(t, []string{"2026-11-01", "2026-12-01", "2027-01-01"}, got)

	got, err = Buckets(dailyG, "2026-12-31", "2027-01-02")
	require.NoError(t, err)
	require.Equal(t, []string{"2026-12-31", "2027-01-01", "2027-01-02"}, got)

	_, err = Buckets(userG, "2026-12-01", "2026-12-02")
	require.ErrorContains(t, err, "not a time group")
}

// BucketExpr must put a report row in the same bucket the keys name, on both engines.
func TestBucketExpr_AgreesWithBucketKey(t *testing.T) {
	t.Parallel()
	db, _ := servicetest.New(t)
	require.NoError(t, db.Exec("CREATE TABLE metric_bucket_probe (day DATE NOT NULL)").Error)
	samples := []string{"2024-02-29", "2026-03-01", "2026-11-30", "2026-12-06", "2026-12-31", "2027-01-01"}
	for _, d := range samples {
		require.NoError(t, db.Exec("INSERT INTO metric_bucket_probe (day) VALUES (?)", d).Error)
	}

	for _, g := range []metricifacev1.GroupType{dailyG, weeklyG, monthlyG, yearlyG} {
		var rows []struct{ Day, Bucket string }
		err := db.Raw("SELECT " + dayText(db.Dialector.Name()) + " AS day, " + BucketExpr(db, g, "day") +
			" AS bucket FROM metric_bucket_probe").Scan(&rows).Error
		require.NoError(t, err, g)
		require.Len(t, rows, len(samples))
		for _, r := range rows {
			want, err := BucketKey(g, r.Day)
			require.NoError(t, err)
			require.Equal(t, want, r.Bucket, "%s of %s", g, r.Day)
		}
	}
}

func dayText(dialect string) string {
	if dialect == "sqlite" {
		// The driver hands a DATE column back as a time; read it as text like the providers will.
		return "strftime('%Y-%m-%d', day)"
	}
	return "to_char(day, 'YYYY-MM-DD')"
}
