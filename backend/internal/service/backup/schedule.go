package backup

import (
	"context"
	"encoding/json"
	"log/slog"
	"os"
	"path/filepath"
	"sort"
	"time"

	backupifacev1 "github.com/justmart/backend/gen/backup_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// The daily automatic backup.
//
// One run per day at the owner's time (shop-local, time.Local). Whether today's
// run happened is read from the backup directory itself — the newest backup of
// kind auto — so it survives restarts and needs no bookkeeping: a PC switched
// off at 02:00 makes the missed backup as soon as it starts. The last run's
// outcome (ok / error + message) is kept in schedule_status.json next to the
// backups, so it is not lost (or rewound) by a restore.

const (
	statusFileName = "schedule_status.json"
	// retryAfter: a failed run is retried at most this often.
	retryAfter = time.Hour
	// tickEvery: how often the scheduler looks at the clock.
	tickEvery = 30 * time.Second
)

// lastSlot is the most recent HH:MM at or before now (shop-local).
func lastSlot(now time.Time, hh, mm int) time.Time {
	slot := time.Date(now.Year(), now.Month(), now.Day(), hh, mm, 0, 0, now.Location())
	if slot.After(now) {
		slot = slot.AddDate(0, 0, -1)
	}
	return slot
}

// shouldRun: the schedule is on, no automatic backup was made since the most
// recent slot, and no attempt failed within retryAfter.
func shouldRun(now time.Time, sch common.BackupSchedule, lastAuto, lastFailure time.Time) bool {
	if !sch.Enabled {
		return false
	}
	hh, mm, ok := common.ParseBackupTime(sch.Time)
	if !ok {
		return false
	}
	slot := lastSlot(now, hh, mm)
	if !lastAuto.Before(slot) {
		return false
	}
	if !lastFailure.IsZero() && now.Sub(lastFailure) < retryAfter {
		return false
	}
	return true
}

// nextRun is when the scheduler will run next (zero when off): now if a run
// is due, else the next slot.
func nextRun(now time.Time, sch common.BackupSchedule, lastAuto, lastFailure time.Time) time.Time {
	if !sch.Enabled {
		return time.Time{}
	}
	hh, mm, ok := common.ParseBackupTime(sch.Time)
	if !ok {
		return time.Time{}
	}
	if shouldRun(now, sch, lastAuto, lastFailure) {
		return now
	}
	next := lastSlot(now, hh, mm).AddDate(0, 0, 1)
	if !lastAuto.Before(lastSlot(now, hh, mm)) {
		return next
	}
	// Waiting out a failure's retry window.
	if retry := lastFailure.Add(retryAfter); retry.Before(next) {
		return retry
	}
	return next
}

// listed is one backup directory as the schedule sees it.
type listed struct {
	name    string
	kind    string
	created time.Time
}

// toPrune: automatic backups older than keepDays, never the newest automatic
// one, never a manual / pre-restore / uploaded one.
func toPrune(all []listed, now time.Time, keepDays int32) []string {
	var autos []listed
	for _, b := range all {
		if b.kind == kindAuto {
			autos = append(autos, b)
		}
	}
	sort.Slice(autos, func(i, j int) bool { return autos[i].created.After(autos[j].created) })
	cutoff := now.AddDate(0, 0, -int(keepDays))
	var out []string
	for i, b := range autos {
		if i == 0 {
			continue
		}
		if b.created.Before(cutoff) {
			out = append(out, b.name)
		}
	}
	return out
}

// scan lists every backup directory with its kind.
func (s *Backups) scan() []listed {
	entries, err := os.ReadDir(s.directory)
	if err != nil {
		return nil
	}
	var out []listed
	for _, e := range entries {
		if !e.IsDir() || !backupNameRe.MatchString(e.Name()) {
			continue
		}
		b := backupFromDir(filepath.Join(s.directory, e.Name()), e.Name())
		kind := readManifest(filepath.Join(s.directory, e.Name(), manifestFileName)).Kind
		if kind == "" {
			kind = kindManual
		}
		out = append(out, listed{name: e.Name(), kind: kind, created: time.Unix(b.CreatedAt, 0)})
	}
	return out
}

func lastAutoOf(all []listed) time.Time {
	var last time.Time
	for _, b := range all {
		if b.kind == kindAuto && b.created.After(last) {
			last = b.created
		}
	}
	return last
}

// runStatus is schedule_status.json.
type runStatus struct {
	At         int64  `json:"at"`
	OK         bool   `json:"ok"`
	Message    string `json:"message,omitempty"`
	BackupName string `json:"backup_name,omitempty"`
}

func (s *Backups) readStatus() runStatus {
	var st runStatus
	b, err := os.ReadFile(filepath.Join(s.directory, statusFileName))
	if err == nil {
		_ = json.Unmarshal(b, &st)
	}
	return st
}

func (s *Backups) writeStatus(st runStatus) {
	if err := s.ensureDir(); err != nil {
		return
	}
	b, _ := json.Marshal(st)
	tmp := filepath.Join(s.directory, statusFileName+".tmp")
	if err := os.WriteFile(tmp, b, 0o644); err == nil {
		_ = os.Rename(tmp, filepath.Join(s.directory, statusFileName))
	}
}

func lastFailureOf(st runStatus) time.Time {
	if st.At == 0 || st.OK {
		return time.Time{}
	}
	return time.Unix(st.At, 0)
}

// ScheduleTick runs the automatic backup when one is due, then prunes.
// Reports whether a backup was attempted. Exported for the tests and the
// scheduler loop; safe to call any time.
func (s *Backups) ScheduleTick(ctx context.Context, now time.Time) bool {
	if s.gate.Closed() {
		return false // a restore holds the database
	}
	sch, err := common.GetBackupSchedule(ctx, s.db)
	if err != nil {
		slog.Warn("backup schedule: read settings", "error", err)
		return false
	}
	all := s.scan()
	if !shouldRun(now, sch, lastAutoOf(all), lastFailureOf(s.readStatus())) {
		return false
	}
	if !s.runMu.TryLock() {
		return false // a manual backup or a restore is running: next tick
	}
	defer s.runMu.Unlock()
	b, err := s.createBackup(ctx, kindAuto, "", nil)
	if err != nil {
		slog.Error("automatic backup failed", "error", err)
		s.writeStatus(runStatus{At: now.Unix(), OK: false, Message: err.Error()})
		return true
	}
	s.writeStatus(runStatus{At: now.Unix(), OK: true, BackupName: b.Name})
	for _, name := range toPrune(s.scan(), now, sch.KeepDays) {
		if err := os.RemoveAll(filepath.Join(s.directory, name)); err != nil {
			slog.Warn("backup schedule: prune", "backup", name, "error", err)
		}
	}
	slog.Info("automatic backup done", "backup", b.Name)
	return true
}

// StartScheduler runs ScheduleTick at start (the missed-run check) and then
// every tickEvery until ctx ends. App.Run starts it.
func (s *Backups) StartScheduler(ctx context.Context) <-chan struct{} {
	done := make(chan struct{})
	go func() {
		defer close(done)
		t := time.NewTicker(tickEvery)
		defer t.Stop()
		for {
			s.ScheduleTick(ctx, time.Now())
			select {
			case <-ctx.Done():
				return
			case <-t.C:
			}
		}
	}()
	return done
}

func runToProto(st runStatus) *backupifacev1.BackupRun {
	return &backupifacev1.BackupRun{At: st.At, Ok: st.OK, Message: st.Message, BackupName: st.BackupName}
}
