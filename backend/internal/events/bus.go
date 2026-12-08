package events

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"strconv"
	"sync"
	"time"

	"gorm.io/gorm"

	sanmessage "github.com/wargasipil/san_message"
	v1 "github.com/wargasipil/san_message/gen/san/message/v1"
	"github.com/wargasipil/san_message/gen/san/message/v1/messagev1connect"
)

// Options configures a Bus. A zero field takes its default.
type Options struct {
	Dir            string        // broker data folder; default "event_data"
	RelayEvery     time.Duration // relay poll; default 1s (Enqueue also wakes it)
	RedeliverAfter time.Duration // republish a row not done this long after its last publish; default 2 min
	AckTimeout     time.Duration // how long a handler may take before the broker redelivers; default 30s
	Log            *slog.Logger  // default slog.Default()
}

func (o Options) withDefaults() Options {
	if o.Dir == "" {
		o.Dir = "event_data"
	}
	if o.RelayEvery == 0 {
		o.RelayEvery = time.Second
	}
	if o.RedeliverAfter == 0 {
		o.RedeliverAfter = 2 * time.Minute
	}
	if o.AckTimeout < time.Second {
		o.AckTimeout = 30 * time.Second
	}
	if o.Log == nil {
		o.Log = slog.Default()
	}
	return o
}

// Bus owns the embedded broker, a loopback-only listener for its Connect
// service (pull subscriptions are only offered over a stream), the relay and
// one pull consumer per registered subscription.
//
// The broker's Connect service has no authentication, so it is NEVER mounted
// on the app's /api mux: it listens on 127.0.0.1 on a port the OS picks, and
// a handler never trusts the message body anyway (it reads the outbox row).
type Bus struct {
	db     *gorm.DB
	reg    *Registry
	opt    Options
	log    *slog.Logger
	broker *sanmessage.Broker
	srv    *http.Server
	url    string

	mu      sync.Mutex
	started bool
	wg      sync.WaitGroup
}

// Open opens the broker in opt.Dir, creates the topics and pull subscribers
// the registry needs (idempotent across restarts) and starts the loopback
// listener. Start runs the relay and consumers; Close stops everything.
func Open(db *gorm.DB, reg *Registry, opt Options) (*Bus, error) {
	opt = opt.withDefaults()
	broker, err := sanmessage.Open(sanmessage.Options{Dir: opt.Dir, Log: opt.Log})
	if err != nil {
		return nil, fmt.Errorf("events: open broker in %s: %w", opt.Dir, err)
	}
	b := &Bus{db: db, reg: reg, opt: opt, log: opt.Log, broker: broker}
	if err := b.ensureTopology(); err != nil {
		_ = broker.Close()
		return nil, err
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		_ = broker.Close()
		return nil, fmt.Errorf("events: listen: %w", err)
	}
	mux := http.NewServeMux()
	mux.Handle(broker.Handler())
	b.srv = &http.Server{Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	sanmessage.ConfigureServer(b.srv)
	b.url = "http://" + ln.Addr().String()
	go func() {
		if err := b.srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			b.log.Error("event bus listener stopped", "err", err)
		}
	}()
	return b, nil
}

func (b *Bus) ensureTopology() error {
	topics := map[string]bool{}
	for _, s := range b.reg.list() {
		if !topics[s.topic] {
			if err := b.broker.CreateTopic(s.topic); err != nil && !errors.Is(err, sanmessage.ErrExists) {
				return fmt.Errorf("events: create topic %s: %w", s.topic, err)
			}
			topics[s.topic] = true
		}
		err := b.broker.CreateSubscriberFrom(s.key(), s.topic, sanmessage.Pull, "", sanmessage.Earliest)
		if err != nil && !errors.Is(err, sanmessage.ErrExists) {
			return fmt.Errorf("events: create subscriber %s: %w", s.key(), err)
		}
	}
	return nil
}

// Start runs the relay and the consumers until ctx is done. Call once.
func (b *Bus) Start(ctx context.Context) {
	b.mu.Lock()
	if b.started {
		b.mu.Unlock()
		return
	}
	b.started = true
	b.mu.Unlock()

	b.wg.Add(1)
	go func() { defer b.wg.Done(); b.relayLoop(ctx) }()
	for _, s := range b.reg.list() {
		b.wg.Add(1)
		go func() { defer b.wg.Done(); b.consumeLoop(ctx, s) }()
	}
}

// Wait blocks until the relay and consumers started by Start have returned
// (after ctx is done), or timeout passes. It reports whether they stopped.
func (b *Bus) Wait(timeout time.Duration) bool {
	done := make(chan struct{})
	go func() { b.wg.Wait(); close(done) }()
	select {
	case <-done:
		return true
	case <-time.After(timeout):
		return false
	}
}

// Close stops the loopback listener and closes the broker (which fsyncs).
// Cancel Start's ctx and Wait first.
func (b *Bus) Close() error {
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = b.srv.Shutdown(shutdownCtx)
	return b.broker.Close()
}

func (b *Bus) relayLoop(ctx context.Context) {
	t := time.NewTicker(b.opt.RelayEvery)
	defer t.Stop()
	for {
		if _, err := b.RelayOnce(ctx); err != nil && ctx.Err() == nil {
			b.log.Error("event relay failed", "err", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-kick:
		case <-t.C:
		}
	}
}

// RelayOnce publishes outbox rows that were never published, then republishes
// rows not done RedeliverAfter after their last publish. Rows of a topic no one
// subscribes to are marked done. It returns how many rows it published.
func (b *Bus) RelayOnce(ctx context.Context) (int, error) {
	published := 0
	stale := time.Now().Add(-b.opt.RedeliverAfter)
	queries := []func(*gorm.DB) *gorm.DB{
		func(q *gorm.DB) *gorm.DB { return q.Where("published_at IS NULL") },
		func(q *gorm.DB) *gorm.DB { return q.Where("published_at < ?", stale) },
	}
	for _, where := range queries {
		var rows []Outbox
		q := b.db.WithContext(ctx).Where("done_at IS NULL")
		if err := where(q).Order("id").Limit(200).Find(&rows).Error; err != nil {
			return published, err
		}
		for _, row := range rows {
			if len(b.reg.subscribersOf(row.Topic)) == 0 {
				if err := markDoneIfComplete(b.db.WithContext(ctx), row.ID, nil); err != nil {
					return published, err
				}
				continue
			}
			if _, err := b.broker.Publish(row.Topic, []byte(strconv.FormatInt(row.ID, 10))); err != nil {
				return published, fmt.Errorf("publish %s #%d: %w", row.Topic, row.ID, err)
			}
			if err := b.db.WithContext(ctx).Model(&Outbox{}).Where("id = ?", row.ID).Updates(map[string]any{
				"published_at":  time.Now(),
				"publish_count": gorm.Expr("publish_count + 1"),
			}).Error; err != nil {
				return published, err
			}
			if row.PublishedAt != nil {
				b.log.Warn("event republished: not applied yet", "topic", row.Topic, "outbox_id", row.ID,
					"publish_count", row.PublishCount+1)
			}
			published++
		}
	}
	return published, nil
}

// consumeLoop keeps one pull stream open for s and applies what arrives. An
// event whose handler fails is not acked: the broker redelivers it after the
// ack timeout, and the relay republishes it later if the broker gives up.
func (b *Bus) consumeLoop(ctx context.Context, s subscription) {
	protocols := new(http.Protocols)
	protocols.SetUnencryptedHTTP2(true)
	client := messagev1connect.NewMessageServiceClient(
		&http.Client{Transport: &http.Transport{Protocols: protocols}}, b.url)
	wait := time.Second
	for ctx.Err() == nil {
		err := b.consumeOnce(ctx, client, s)
		if ctx.Err() != nil {
			return
		}
		b.log.Warn("event consumer reconnecting", "subscriber", s.key(), "err", err, "in", wait)
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
		wait = min(wait*2, 30*time.Second)
	}
}

func (b *Bus) consumeOnce(ctx context.Context, client messagev1connect.MessageServiceClient, s subscription) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	stream := client.Subscribe(ctx)
	defer stream.CloseResponse()
	defer stream.CloseRequest()
	// Once an event has come, a Receive waiting for the next one does not see
	// ctx end (the same thing San Tower works around): end the request then,
	// and the broker ends the stream. sendMu keeps that apart from a Send.
	var sendMu sync.Mutex
	send := func(m *v1.SubscribeRequest) error {
		sendMu.Lock()
		defer sendMu.Unlock()
		return stream.Send(m)
	}
	stop := context.AfterFunc(ctx, func() {
		sendMu.Lock()
		defer sendMu.Unlock()
		_ = stream.CloseRequest()
	})
	defer stop()

	hello := &v1.SubscribeRequest{Payload: &v1.SubscribeRequest_Hello{Hello: &v1.Hello{
		Subscriber:        s.key(),
		AckTimeoutSeconds: uint32(b.opt.AckTimeout / time.Second),
	}}}
	if err := send(hello); err != nil {
		return err
	}
	for {
		resp, err := stream.Receive()
		if err != nil {
			return err
		}
		ev := resp.GetEvent()
		if ev == nil {
			continue
		}
		id, perr := strconv.ParseInt(string(ev.GetData()), 10, 64)
		if perr == nil {
			_, err = b.reg.Apply(ctx, b.db, s.name, id)
		}
		switch {
		case perr != nil:
			b.log.Error("event bus: unreadable event, skipped", "subscriber", s.key(), "data", string(ev.GetData()))
		case errors.Is(err, ErrUnknownEvent):
			b.log.Warn("event bus: no outbox row for event, skipped", "subscriber", s.key(), "outbox_id", id)
		case err != nil:
			if ctx.Err() != nil {
				return ctx.Err()
			}
			b.log.Error("event handler failed; will retry", "subscriber", s.key(), "outbox_id", id, "err", err)
			continue // no ack: redelivered after the ack timeout
		}
		ack := &v1.SubscribeRequest{Payload: &v1.SubscribeRequest_Ack{Ack: &v1.Ack{EventId: ev.GetId()}}}
		if err := send(ack); err != nil {
			return err
		}
	}
}
