package backup

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/justmart/backend/internal/service/common"
)

func at(s string) time.Time {
	t, err := time.ParseInLocation("2006-01-02 15:04", s, time.Local)
	if err != nil {
		panic(err)
	}
	return t
}

var daily = common.BackupSchedule{Enabled: true, Time: "02:00", KeepDays: 30}

// acceptance: BACKUP-2
func TestShouldRun_MissedRunAtStartAndOncePerDay(t *testing.T) {
	// The PC was off at 02:00 and starts at 08:00: the missed backup runs now.
	require.True(t, shouldRun(at("2026-12-15 08:00"), daily, at("2026-12-14 02:00"), time.Time{}))
	// Ran today already (at the slot or later): nothing until tomorrow 02:00.
	require.False(t, shouldRun(at("2026-12-15 08:00"), daily, at("2026-12-15 02:00"), time.Time{}))
	require.False(t, shouldRun(at("2026-12-16 01:59"), daily, at("2026-12-15 08:00"), time.Time{}))
	require.True(t, shouldRun(at("2026-12-16 02:00"), daily, at("2026-12-15 08:00"), time.Time{}))
	// Started at 01:00 after two days off: yesterday's slot was missed.
	require.True(t, shouldRun(at("2026-12-15 01:00"), daily, at("2026-12-13 02:00"), time.Time{}))
	// Never made one: the first runs at once.
	require.True(t, shouldRun(at("2026-12-15 08:00"), daily, time.Time{}, time.Time{}))
	// Off = never.
	off := daily
	off.Enabled = false
	require.False(t, shouldRun(at("2026-12-15 08:00"), off, time.Time{}, time.Time{}))
}

// acceptance: BACKUP-4
func TestShouldRun_FailureRetriedAfterAnHour(t *testing.T) {
	last := at("2026-12-14 02:00")
	failed := at("2026-12-15 02:00")
	require.False(t, shouldRun(at("2026-12-15 02:30"), daily, last, failed))
	require.True(t, shouldRun(at("2026-12-15 03:00"), daily, last, failed))
	require.Equal(t, at("2026-12-15 03:00"), nextRun(at("2026-12-15 02:30"), daily, last, failed))
	require.Equal(t, at("2026-12-16 02:00"), nextRun(at("2026-12-15 09:00"), daily, at("2026-12-15 02:00"), time.Time{}))
	require.True(t, nextRun(at("2026-12-15 09:00"), common.BackupSchedule{Time: "02:00", KeepDays: 30}, time.Time{}, time.Time{}).IsZero())
}

// acceptance: BACKUP-3
func TestToPrune_OnlyOldAutomaticBackups(t *testing.T) {
	now := at("2026-12-15 02:00")
	all := []listed{
		{name: "auto-new", kind: kindAuto, created: at("2026-12-15 02:00")},
		{name: "auto-29d", kind: kindAuto, created: at("2026-11-16 02:00")},
		{name: "auto-31d", kind: kindAuto, created: at("2026-11-14 02:00")},
		{name: "auto-90d", kind: kindAuto, created: at("2026-09-16 02:00")},
		{name: "manual-1y", kind: kindManual, created: at("2025-12-01 10:00")},
		{name: "pre-1y", kind: kindPreRestore, created: at("2025-12-01 10:00")},
		{name: "upload-1y", kind: kindUpload, created: at("2025-12-01 10:00")},
	}
	require.ElementsMatch(t, []string{"auto-31d", "auto-90d"}, toPrune(all, now, 30))

	// The newest automatic backup survives even when it is older than the window.
	stale := []listed{{name: "only-auto", kind: kindAuto, created: at("2026-01-01 02:00")}}
	require.Empty(t, toPrune(stale, now, 30))
}
