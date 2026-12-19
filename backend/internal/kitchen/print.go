package kitchen

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"sync"
	"time"

	"gorm.io/gorm"

	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/printer"
	"github.com/justmart/backend/internal/service/common"
)

// Dispatch sends a rendered ticket to a station's printer.
type Dispatch func(ctx context.Context, st *model.KitchenStation, payload []byte, jobID string) error

// Printer prints the PENDING tickets in the background, one at a time, so a
// printer that is off never holds up the till: the send commits, the ticket
// waits as PENDING, and a FAILED ticket says why ("Cetak ulang" tries again).
type Printer struct {
	db       *gorm.DB
	dispatch Dispatch
	width    func(ctx context.Context) int
	mu       sync.Mutex // one print run at a time (worker + a reprint)
	kick     chan struct{}
}

// NewPrinter builds the ticket printer. width is the paper's characters per
// line (the receipt width setting).
func NewPrinter(db *gorm.DB, dispatch Dispatch, width func(ctx context.Context) int) *Printer {
	return &Printer{db: db, dispatch: dispatch, width: width, kick: make(chan struct{}, 1)}
}

// SetDispatch swaps the dispatch (tests).
func (p *Printer) SetDispatch(d Dispatch) { p.dispatch = d }

// Kick wakes the worker (after a send), without waiting for its tick.
func (p *Printer) Kick() {
	select {
	case p.kick <- struct{}{}:
	default:
	}
}

// Start runs the worker until ctx ends. A ticket left PRINTING by a process
// that stopped mid-print is marked FAILED (it may or may not have printed:
// "Cetak ulang" is the cook's call, never an automatic second copy).
func (p *Printer) Start(ctx context.Context) {
	if err := p.db.WithContext(ctx).Model(&model.KitchenTicket{}).Where("print_state = ?", PrintPrinting).
		Updates(map[string]any{"print_state": PrintFailed, "print_error": "terputus saat mencetak", "updated_at": time.Now()}).Error; err != nil {
		slog.Warn("kitchen printer: reset", "error", err)
	}
	go func() {
		tick := time.NewTicker(2 * time.Second)
		defer tick.Stop()
		for {
			if _, err := p.PrintPending(ctx); err != nil && ctx.Err() == nil {
				slog.Warn("kitchen printer", "error", err)
			}
			select {
			case <-ctx.Done():
				return
			case <-tick.C:
			case <-p.kick:
			}
		}
	}()
}

// PrintPending prints every PENDING ticket, oldest first. Returns how many
// it tried.
func (p *Printer) PrintPending(ctx context.Context) (int, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	n := 0
	for {
		var t model.KitchenTicket
		err := p.db.WithContext(ctx).Where("print_state = ?", PrintPending).Order("created_at, id").First(&t).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return n, nil
		}
		if err != nil {
			return n, err
		}
		res := p.db.WithContext(ctx).Model(&model.KitchenTicket{}).Where("id = ? AND print_state = ?", t.ID, PrintPending).
			Updates(map[string]any{"print_state": PrintPrinting, "updated_at": time.Now()})
		if res.Error != nil {
			return n, res.Error
		}
		if res.RowsAffected == 0 {
			continue
		}
		n++
		perr := p.print(ctx, t.ID, false)
		if err := p.record(ctx, t.ID, perr); err != nil {
			return n, err
		}
	}
}

// Reprint prints one ticket again now ("Cetak ulang"); the error is the
// printer's (ErrNoPrinter when its station has none).
func (p *Printer) Reprint(ctx context.Context, id string) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	perr := p.print(ctx, id, true)
	if errors.Is(perr, ErrNoPrinter) || errors.Is(perr, ErrNotFound) {
		return perr
	}
	if err := p.record(ctx, id, perr); err != nil {
		return err
	}
	return perr
}

// ErrNoPrinter: the ticket's station has no printer.
var ErrNoPrinter = errors.New("kitchen: station has no printer")

func (p *Printer) record(ctx context.Context, id string, perr error) error {
	now := time.Now()
	up := map[string]any{"updated_at": now}
	if perr != nil {
		up["print_state"] = PrintFailed
		msg := perr.Error()
		if r := []rune(msg); len(r) > 200 {
			msg = string(r[:200])
		}
		up["print_error"] = msg
	} else {
		up["print_state"] = PrintPrinted
		up["print_error"] = ""
		up["printed_at"] = now
		up["print_count"] = gorm.Expr("print_count + 1")
	}
	return p.db.WithContext(ctx).Model(&model.KitchenTicket{}).Where("id = ?", id).Updates(up).Error
}

func (p *Printer) print(ctx context.Context, id string, reprint bool) error {
	var t model.KitchenTicket
	if err := p.db.WithContext(ctx).Preload("Lines", func(q *gorm.DB) *gorm.DB { return q.Order("sort_order") }).
		Where("id = ?", id).First(&t).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrNotFound
		}
		return err
	}
	if t.StationID == nil {
		return ErrNoPrinter
	}
	var st model.KitchenStation
	if err := p.db.WithContext(ctx).Where("id = ?", *t.StationID).First(&st).Error; err != nil {
		return ErrNoPrinter
	}
	if !Printable(&st) {
		return ErrNoPrinter
	}
	if p.dispatch == nil {
		return errors.New("printing is not set up")
	}
	payload := printer.RenderKitchenTicket(Render(t, reprint && t.PrintCount > 0), p.width(ctx))
	return p.dispatch(ctx, &st, payload, "kitchen-"+t.ID)
}

// Render is the printed form of a ticket.
func Render(t model.KitchenTicket, reprint bool) printer.KitchenTicket {
	out := printer.KitchenTicket{
		Station: t.StationName, Void: t.Kind == KindVoid, Table: t.TableLabel, QueueNo: t.QueueNo,
		OrderName: t.OrderName, OrderType: OrderTypeWords(t.OrderType), Round: t.Round, At: t.CreatedAt.Local(),
		Waiter: t.WaiterName, Actor: t.ActorName, Reason: t.Reason, Reprint: reprint,
	}
	for _, l := range t.Lines {
		out.Lines = append(out.Lines, printer.KitchenTicketLine{
			Qty: l.Qty, Name: l.ProductName, Unit: l.UnitName, Options: SplitOptions(l.Options), Note: l.Note,
		})
	}
	return out
}

// OrderTypeWords is the ticket's words for an order type (Indonesian, like
// every printed line).
func OrderTypeWords(s string) string {
	switch strings.ToUpper(s) {
	case "DINE_IN":
		return "Makan di sini"
	case "TAKEAWAY":
		return "Bawa pulang"
	case "OJOL":
		return "Ojol"
	}
	return ""
}

// ReceiptWidth is the shop's paper width setting, else fallback.
func ReceiptWidth(db *gorm.DB, fallback int) func(ctx context.Context) int {
	return func(ctx context.Context) int {
		if w, err := common.GetReceiptWidth(ctx, db); err == nil && w > 0 {
			return int(w)
		}
		if fallback > 0 {
			return fallback
		}
		return 48
	}
}
