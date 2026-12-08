package events_test

import (
	"context"
	"errors"
	"testing"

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
