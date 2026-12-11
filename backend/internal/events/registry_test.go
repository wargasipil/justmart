package events_test

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/service/servicetest"
)

func newDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, _ := servicetest.New(t)
	return db
}

func enqueue(t *testing.T, db *gorm.DB, topic string, payload any) int64 {
	t.Helper()
	var id int64
	require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
		var err error
		id, err = events.Enqueue(tx, topic, payload)
		return err
	}))
	return id
}

func outbox(t *testing.T, db *gorm.DB, id int64) events.Outbox {
	t.Helper()
	var row events.Outbox
	require.NoError(t, db.Where("id = ?", id).First(&row).Error)
	return row
}

func TestEnqueue_RollsBackWithTheCaller(t *testing.T) {
	t.Parallel()
	db := newDB(t)
	boom := errors.New("the sale failed")
	err := db.Transaction(func(tx *gorm.DB) error {
		if _, err := events.Enqueue(tx, "t", map[string]int{"n": 1}); err != nil {
			return err
		}
		return boom
	})
	require.ErrorIs(t, err, boom)
	var n int64
	require.NoError(t, db.Model(&events.Outbox{}).Count(&n).Error)
	require.Zero(t, n, "no event without its change")
}

func TestApply_OncePerSubscriber(t *testing.T) {
	t.Parallel()
	db := newDB(t)
	reg := events.NewRegistry()
	calls := 0
	reg.Handle("a", "t", func(ctx context.Context, tx *gorm.DB, ev events.Event) error {
		var p struct{ N int }
		require.NoError(t, ev.Decode(&p))
		require.Equal(t, 7, p.N)
		calls++
		return nil
	})
	id := enqueue(t, db, "t", map[string]int{"N": 7})

	applied, err := reg.Apply(context.Background(), db, "a", id)
	require.NoError(t, err)
	require.True(t, applied)
	applied, err = reg.Apply(context.Background(), db, "a", id)
	require.NoError(t, err)
	require.False(t, applied)
	require.Equal(t, 1, calls)
	require.NotNil(t, outbox(t, db, id).DoneAt)
}

func TestApply_FailureRollsTheClaimBack(t *testing.T) {
	t.Parallel()
	db := newDB(t)
	reg := events.NewRegistry()
	fail := true
	reg.Handle("a", "t", func(ctx context.Context, tx *gorm.DB, ev events.Event) error {
		if fail {
			return errors.New("db hiccup")
		}
		return nil
	})
	id := enqueue(t, db, "t", nil)
	_, err := reg.Apply(context.Background(), db, "a", id)
	require.Error(t, err)
	require.Nil(t, outbox(t, db, id).DoneAt)

	fail = false
	applied, err := reg.Apply(context.Background(), db, "a", id)
	require.NoError(t, err)
	require.True(t, applied, "the failed attempt left no claim behind")
}

func TestApply_DoneOnlyWhenEverySubscriberApplied(t *testing.T) {
	t.Parallel()
	db := newDB(t)
	reg := events.NewRegistry()
	noop := func(context.Context, *gorm.DB, events.Event) error { return nil }
	reg.Handle("a", "t", noop)
	reg.Handle("b", "t", noop)
	id := enqueue(t, db, "t", nil)

	_, err := reg.Apply(context.Background(), db, "a", id)
	require.NoError(t, err)
	require.Nil(t, outbox(t, db, id).DoneAt)
	_, err = reg.Apply(context.Background(), db, "b", id)
	require.NoError(t, err)
	require.NotNil(t, outbox(t, db, id).DoneAt)
}

func TestApply_UnknownOrForeign(t *testing.T) {
	t.Parallel()
	db := newDB(t)
	reg := events.NewRegistry()
	reg.Handle("a", "t", func(context.Context, *gorm.DB, events.Event) error { return nil })
	_, err := reg.Apply(context.Background(), db, "a", 999_999)
	require.ErrorIs(t, err, events.ErrUnknownEvent)

	other := enqueue(t, db, "other", nil)
	_, err = reg.Apply(context.Background(), db, "a", other)
	require.Error(t, err, "a does not handle topic other")

	require.Panics(t, func() { reg.Handle("a", "t", nil) }, "one handler per (subscriber, topic)")
}

// meeting lets two handlers find out whether they run side by side: each one, on arriving, waits up to window for the
// other. Side by side, both are inside at once (most == 2); run one after the other, the first gives up waiting and
// leaves before the second arrives (most == 1).
type meeting struct {
	window          time.Duration
	arrived, inside atomic.Int32
	most            atomic.Int32 // the most handlers inside at once
}

func (m *meeting) attend() {
	n := m.inside.Add(1)
	defer m.inside.Add(-1)
	for seen := m.most.Load(); n > seen && !m.most.CompareAndSwap(seen, n); seen = m.most.Load() {
	}
	m.arrived.Add(1)
	for deadline := time.Now().Add(m.window); m.arrived.Load() < 2 && time.Now().Before(deadline); {
		time.Sleep(5 * time.Millisecond)
	}
}

// delivery is one Apply call: a subscriber and an outbox id.
type delivery struct {
	name string
	id   int64
}

// applyTogether runs each delivery in its own goroutine, all released at once, and returns their errors.
func applyTogether(db *gorm.DB, reg *events.Registry, deliveries ...delivery) []error {
	start := make(chan struct{})
	errs := make([]error, len(deliveries))
	var wg sync.WaitGroup
	for i, d := range deliveries {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			_, errs[i] = reg.Apply(context.Background(), db, d.name, d.id)
		}()
	}
	close(start)
	wg.Wait()
	return errs
}

// One subscriber applies one event at a time, across all its topics. A report recomputes a cell from a SELECT and
// writes it back (DELETE, INSERT), and two of its topics can touch the same cell: side by side on Postgres, the second
// INSERT broke the cell's primary key (the event then waited 30 s for its redelivery). SQLite's one-connection pool
// runs them one after the other anyway.
func TestApply_ASubscriberAppliesOneEventAtATimeAcrossItsTopics(t *testing.T) {
	t.Parallel()
	db := newDB(t)
	reg := events.NewRegistry()
	m := &meeting{window: 1500 * time.Millisecond}
	h := func(context.Context, *gorm.DB, events.Event) error { m.attend(); return nil }
	reg.Handle("report", "completed", h)
	reg.Handle("report", "refunded", h)
	completed := enqueue(t, db, "completed", nil)
	refunded := enqueue(t, db, "refunded", nil)

	for _, err := range applyTogether(db, reg, delivery{"report", completed}, delivery{"report", refunded}) {
		require.NoError(t, err)
	}
	require.Equal(t, int32(2), m.arrived.Load(), "both events applied")
	require.Equal(t, int32(1), m.most.Load(), "never two of one subscriber's handlers at once")
}

// The subscribers of one row apply it one at a time, so the last of them sees every claim and marks the row done.
// Side by side on Postgres, each counted the claims before the other committed, saw only its own, neither set
// done_at, and the relay republished the row every two minutes for ever. The meeting sits right after that count (a
// query callback on event_consumed), where the race was.
func TestApply_SubscribersOfOneRowSideBySideMarkItDone(t *testing.T) {
	t.Parallel()
	db := newDB(t)
	m := &meeting{window: 1500 * time.Millisecond}
	require.NoError(t, db.Callback().Query().After("gorm:query").Register("test:meet_after_counting_claims",
		func(q *gorm.DB) {
			if q.Statement.Table == "event_consumed" {
				m.attend()
			}
		}))
	reg := events.NewRegistry()
	noop := func(context.Context, *gorm.DB, events.Event) error { return nil }
	reg.Handle("finance", "t", noop)
	reg.Handle("report", "t", noop)
	id := enqueue(t, db, "t", nil)

	for _, err := range applyTogether(db, reg, delivery{"finance", id}, delivery{"report", id}) {
		require.NoError(t, err)
	}
	require.Equal(t, int32(2), m.arrived.Load(), "both subscribers applied the row")
	require.NotNil(t, outbox(t, db, id).DoneAt, "the second to apply it counted both claims")
}

// A row every subscriber applied but left without done_at (by a build before the row lock) is marked done by the next
// delivery to any of them: the republish that brings it back is its last.
func TestApply_ARepublishedRowEveryoneAppliedIsMarkedDone(t *testing.T) {
	t.Parallel()
	db := newDB(t)
	reg := events.NewRegistry()
	calls := 0
	h := func(context.Context, *gorm.DB, events.Event) error { calls++; return nil }
	reg.Handle("a", "t", h)
	reg.Handle("b", "t", h)
	id := enqueue(t, db, "t", nil)
	for _, name := range []string{"a", "b"} {
		_, err := reg.Apply(context.Background(), db, name, id)
		require.NoError(t, err)
	}
	require.NoError(t, db.Model(&events.Outbox{}).Where("id = ?", id).Update("done_at", nil).Error)

	applied, err := reg.Apply(context.Background(), db, "a", id)
	require.NoError(t, err)
	require.False(t, applied, "a applied it already")
	require.Equal(t, 2, calls, "no handler runs twice")
	require.NotNil(t, outbox(t, db, id).DoneAt)

	// A row some subscriber has not applied yet stays open.
	open := enqueue(t, db, "t", nil)
	_, err = reg.Apply(context.Background(), db, "a", open)
	require.NoError(t, err)
	_, err = reg.Apply(context.Background(), db, "a", open)
	require.NoError(t, err)
	require.Nil(t, outbox(t, db, open).DoneAt, "b has not applied it")
}
