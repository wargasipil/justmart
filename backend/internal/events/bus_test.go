package events_test

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"github.com/justmart/backend/internal/events"
)

// counter records how many times a handler applied each outbox id (only
// successful applies: Apply returns before the claim commits otherwise).
type counter struct {
	mu sync.Mutex
	n  map[int64]int
}

func (c *counter) handler(failFirst int) events.Handler {
	seen := map[int64]int{}
	return func(ctx context.Context, tx *gorm.DB, ev events.Event) error {
		c.mu.Lock()
		defer c.mu.Unlock()
		seen[ev.ID]++
		if seen[ev.ID] <= failFirst {
			return errors.New("not yet")
		}
		c.n[ev.ID]++
		return nil
	}
}

func (c *counter) get(id int64) int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.n[id]
}

func startBus(t *testing.T, db *gorm.DB, reg *events.Registry, dir string) (*events.Bus, context.CancelFunc) {
	t.Helper()
	bus, err := events.Open(db, reg, events.Options{
		// RedeliverAfter is long on purpose: under a loaded test run a handler
		// can take longer than a short one, and the relay would then (rightly)
		// republish, which makes publish counts timing-dependent. The tests that
		// need a stale row backdate published_at instead.
		Dir: dir, RelayEvery: 50 * time.Millisecond, RedeliverAfter: time.Minute, AckTimeout: time.Second,
	})
	require.NoError(t, err)
	ctx, cancel := context.WithCancel(context.Background())
	bus.Start(ctx)
	stopped := false
	stop := func() {
		if stopped {
			return
		}
		stopped = true
		cancel()
		require.True(t, bus.Wait(10*time.Second), "bus stops when its context is cancelled")
		require.NoError(t, bus.Close())
	}
	t.Cleanup(stop)
	return bus, stop
}

func waitDone(t *testing.T, db *gorm.DB, ids ...int64) {
	t.Helper()
	require.Eventually(t, func() bool {
		var n int64
		if err := db.Model(&events.Outbox{}).Where("id IN ? AND done_at IS NOT NULL", ids).Count(&n).Error; err != nil {
			return false
		}
		return int(n) == len(ids)
	}, 20*time.Second, 50*time.Millisecond, "outbox rows %v applied", ids)
}

func TestBus_DeliversEachEventOnce(t *testing.T) {
	t.Parallel()
	db := newDB(t)
	c := &counter{n: map[int64]int{}}
	reg := events.NewRegistry()
	reg.Handle("ledger", "sale_completed", c.handler(0))
	startBus(t, db, reg, t.TempDir())

	var ids []int64
	for i := 0; i < 5; i++ {
		ids = append(ids, enqueue(t, db, "sale_completed", map[string]int{"i": i}))
	}
	waitDone(t, db, ids...)
	time.Sleep(300 * time.Millisecond) // a few relay ticks
	for _, id := range ids {
		require.Equal(t, 1, c.get(id), "outbox #%d", id)
		require.Equal(t, 1, outbox(t, db, id).PublishCount)
	}
}

func TestBus_FailingHandlerIsRetried(t *testing.T) {
	t.Parallel()
	db := newDB(t)
	c := &counter{n: map[int64]int{}}
	reg := events.NewRegistry()
	reg.Handle("ledger", "sale_completed", c.handler(2))
	startBus(t, db, reg, t.TempDir())

	id := enqueue(t, db, "sale_completed", nil)
	waitDone(t, db, id)
	require.Equal(t, 1, c.get(id))
}

// The broker fsyncs once a second, so a crash can lose an event it already
// accepted. The outbox row says "published" but was never applied: the relay
// publishes it again once RedeliverAfter has passed.
func TestBus_EventLostByTheBrokerIsRepublished(t *testing.T) {
	t.Parallel()
	db := newDB(t)
	id := enqueue(t, db, "sale_completed", nil)
	require.NoError(t, db.Model(&events.Outbox{}).Where("id = ?", id).Updates(map[string]any{
		"published_at": time.Now().Add(-time.Hour), "publish_count": 1,
	}).Error)

	c := &counter{n: map[int64]int{}}
	reg := events.NewRegistry()
	reg.Handle("ledger", "sale_completed", c.handler(0))
	startBus(t, db, reg, t.TempDir()) // a fresh, empty broker folder

	waitDone(t, db, id)
	require.Equal(t, 1, c.get(id))
	require.Equal(t, 2, outbox(t, db, id).PublishCount)
}

// A done row is never published again, however old its last publish is.
func TestBus_DoneRowIsNotRepublished(t *testing.T) {
	t.Parallel()
	db := newDB(t)
	id := enqueue(t, db, "sale_completed", nil)
	require.NoError(t, db.Model(&events.Outbox{}).Where("id = ?", id).Updates(map[string]any{
		"published_at": time.Now().Add(-time.Hour), "publish_count": 1, "done_at": time.Now().Add(-time.Hour),
	}).Error)
	c := &counter{n: map[int64]int{}}
	reg := events.NewRegistry()
	reg.Handle("ledger", "sale_completed", c.handler(0))
	startBus(t, db, reg, t.TempDir())
	time.Sleep(500 * time.Millisecond) // ten relay ticks
	require.Equal(t, 1, outbox(t, db, id).PublishCount)
	require.Zero(t, c.get(id))
}

func TestBus_TopicWithoutSubscribersIsMarkedDone(t *testing.T) {
	t.Parallel()
	db := newDB(t)
	reg := events.NewRegistry()
	reg.Handle("ledger", "sale_completed", (&counter{n: map[int64]int{}}).handler(0))
	startBus(t, db, reg, t.TempDir())
	id := enqueue(t, db, "nobody_listens", nil)
	waitDone(t, db, id)
	require.Zero(t, outbox(t, db, id).PublishCount, "not published: there is no one to deliver to")
}

// Stop the bus with events still queued, start it again on the same folder:
// the queued ones are applied, the applied ones are not applied again.
func TestBus_RestartOnTheSameFolder(t *testing.T) {
	t.Parallel()
	db := newDB(t)
	dir := t.TempDir()
	c := &counter{n: map[int64]int{}}

	reg1 := events.NewRegistry()
	reg1.Handle("ledger", "sale_completed", c.handler(0))
	_, stop := startBus(t, db, reg1, dir)
	first := enqueue(t, db, "sale_completed", nil)
	waitDone(t, db, first)
	stop()

	queued := enqueue(t, db, "sale_completed", nil) // while the bus is down

	reg2 := events.NewRegistry()
	reg2.Handle("ledger", "sale_completed", c.handler(0))
	startBus(t, db, reg2, dir)
	waitDone(t, db, queued)
	time.Sleep(300 * time.Millisecond)
	require.Equal(t, 1, c.get(first), "not applied again after the restart")
	require.Equal(t, 1, c.get(queued))
}
