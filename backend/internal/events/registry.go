package events

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"hash/fnv"
	"slices"
	"sync"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Event is what a Handler gets: the outbox row, read from the database.
type Event struct {
	ID         int64
	Topic      string
	Payload    []byte
	OccurredAt time.Time // the row's created_at
}

// Decode unmarshals the payload into v.
func (e Event) Decode(v any) error { return json.Unmarshal(e.Payload, v) }

// Handler applies one event inside tx, the transaction that also records the
// claim. Returning an error rolls both back; the event is delivered again.
// A handler must use tx only (on SQLite the pool has one connection).
type Handler func(ctx context.Context, tx *gorm.DB, ev Event) error

type subscription struct {
	name    string // subscriber name, e.g. "finance"
	topic   string
	handler Handler
}

// key is the broker's subscriber key: unique across topics.
func (s subscription) key() string { return s.name + "-" + s.topic }

// Registry holds who handles what. Services register at construction; the Bus
// runs them.
type Registry struct {
	mu   sync.Mutex
	subs []subscription
}

func NewRegistry() *Registry { return &Registry{} }

// Handle registers subscriber name for topic. One handler per (name, topic).
func (r *Registry) Handle(name, topic string, h Handler) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, s := range r.subs {
		if s.name == name && s.topic == topic {
			panic(fmt.Sprintf("events: %s already handles %s", name, topic))
		}
	}
	r.subs = append(r.subs, subscription{name: name, topic: topic, handler: h})
}

func (r *Registry) list() []subscription {
	r.mu.Lock()
	defer r.mu.Unlock()
	return slices.Clone(r.subs)
}

func (r *Registry) find(name, topic string) (subscription, bool) {
	for _, s := range r.list() {
		if s.name == name && s.topic == topic {
			return s, true
		}
	}
	return subscription{}, false
}

// subscribersOf is the names that must apply a topic's events before done_at.
func (r *Registry) subscribersOf(topic string) []string {
	var out []string
	for _, s := range r.list() {
		if s.topic == topic {
			out = append(out, s.name)
		}
	}
	return out
}

// ErrUnknownEvent: the broker carried an id with no outbox row (for example
// after a database restore). The caller acks it and moves on.
var ErrUnknownEvent = errors.New("events: no outbox row for this event")

// Apply runs subscriber name's handler for outbox row id exactly once: in one
// transaction it claims (id, name) in event_consumed, runs the handler, and
// sets done_at once every subscriber of the topic has applied the row. A row
// already claimed by name is a no-op (applied=false), apart from setting a
// done_at that is still missing. Exported so tests and the consumer loop share
// one path.
//
// Two locks make Apply behave on Postgres as it does on SQLite, whose
// single-connection pool already runs one transaction at a time:
//   - one subscriber applies one event at a time, across all of its topics
//     (serializeSubscriber). A report subscriber recomputes a cell (DELETE,
//     then INSERT) from a SELECT, and two of its topics touch the same cells
//     (a sale's completion and another sale's refund on the same day): run
//     side by side, the second INSERT broke the cell's primary key and the
//     event waited for the 30 s redelivery, or a fold wrote sums read before
//     the other one committed.
//   - the subscribers of one row apply it one at a time (the row is read FOR
//     UPDATE), so the last of them counts every claim and sets done_at. Side
//     by side, each counted only its own claim, and the row was republished
//     every RedeliverAfter for ever.
//
// Apply takes the subscriber lock first, holding nothing, and the row second,
// holding only its subscriber lock (which only transactions that hold nothing
// wait for). Both are held until the transaction ends. So the two locks cannot
// close a deadlock.
func (r *Registry) Apply(ctx context.Context, db *gorm.DB, name string, id int64) (applied bool, err error) {
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := serializeSubscriber(tx, name); err != nil {
			return err
		}
		var row Outbox
		if err := lockRow(tx).Where("id = ?", id).First(&row).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrUnknownEvent
			}
			return err
		}
		sub, ok := r.find(name, row.Topic)
		if !ok {
			return fmt.Errorf("events: %s does not handle %s", name, row.Topic)
		}
		claim := tx.Clauses(clause.OnConflict{DoNothing: true}).
			Create(&Consumed{OutboxID: row.ID, Subscriber: name, ConsumedAt: time.Now()})
		if claim.Error != nil {
			return claim.Error
		}
		if claim.RowsAffected == 0 {
			// Already applied by this subscriber. A row every subscriber applied
			// can still lack done_at (left so by a build before the row lock):
			// set it now, so the republish that brought it here is its last.
			return markDoneIfComplete(tx, row.ID, r.subscribersOf(row.Topic))
		}
		ev := Event{ID: row.ID, Topic: row.Topic, Payload: []byte(row.Payload), OccurredAt: row.CreatedAt}
		if err := sub.handler(ctx, tx, ev); err != nil {
			return fmt.Errorf("events: %s on %s #%d: %w", name, row.Topic, row.ID, err)
		}
		applied = true
		return markDoneIfComplete(tx, row.ID, r.subscribersOf(row.Topic))
	})
	return applied, err
}

// markDoneIfComplete sets done_at when every name in subs has a claim on id.
func markDoneIfComplete(tx *gorm.DB, id int64, subs []string) error {
	if len(subs) > 0 {
		var n int64
		if err := tx.Model(&Consumed{}).
			Where("outbox_id = ? AND subscriber IN ?", id, subs).Count(&n).Error; err != nil {
			return err
		}
		if int(n) < len(subs) {
			return nil
		}
	}
	return tx.Model(&Outbox{}).Where("id = ? AND done_at IS NULL", id).
		Update("done_at", time.Now()).Error
}

func isPostgres(tx *gorm.DB) bool { return tx.Dialector.Name() == "postgres" }

// serializeSubscriber makes the transaction wait until no other transaction of
// subscriber name holds the lock, and holds it until it ends. A no-op on
// SQLite, whose pool runs one transaction at a time anyway.
func serializeSubscriber(tx *gorm.DB, name string) error {
	if !isPostgres(tx) {
		return nil
	}
	return tx.Exec("SELECT pg_advisory_xact_lock(?)", subscriberLockKey(name)).Error
}

// subscriberLockKey is subscriber name's advisory lock key: a 64-bit hash, the
// same on every run, of a string no other advisory lock in the app uses.
func subscriberLockKey(name string) int64 {
	h := fnv.New64a()
	_, _ = h.Write([]byte("justmart/events/subscriber:" + name))
	return int64(h.Sum64())
}

// lockRow reads FOR UPDATE on Postgres. SQLite has no row locks and needs none
// (one transaction at a time), so it reads plainly there.
func lockRow(tx *gorm.DB) *gorm.DB {
	if !isPostgres(tx) {
		return tx
	}
	return tx.Clauses(clause.Locking{Strength: "UPDATE"})
}
