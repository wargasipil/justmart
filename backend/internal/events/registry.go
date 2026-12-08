package events

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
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
// already claimed by name is a no-op (applied=false). Exported so tests and
// the consumer loop share one path.
func (r *Registry) Apply(ctx context.Context, db *gorm.DB, name string, id int64) (applied bool, err error) {
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var row Outbox
		if err := tx.Where("id = ?", id).First(&row).Error; err != nil {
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
			return nil // already applied by this subscriber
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
