// Package kitchen is the restaurant's kitchen domain (card R8, mockup
// resto_kitchen_1): routing a send's dishes to stations, writing the kitchen
// tickets (one per station per send, plus BATAL tickets for dishes taken off
// after firing), the Di dapur / Siap / Diantar status read from them, and the
// background ticket printer. SaleService writes tickets inside its own
// transactions (fireKitchen, the BATAL paths); KitchenService (the API) reads
// and works them. No HTTP here, no proto: plain rows and rules.
package kitchen

import (
	"context"
	"errors"
	"sort"
	"strings"
	"time"

	"gorm.io/gorm"

	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

const (
	KindOrder = "ORDER"
	KindVoid  = "VOID"

	StatusOpen = "OPEN"
	StatusDone = "DONE"

	PrintNone     = "NONE"
	PrintPending  = "PENDING"
	PrintPrinting = "PRINTING"
	PrintPrinted  = "PRINTED"
	PrintFailed   = "FAILED"

	PrinterNone    = ""
	PrinterReceipt = "RECEIPT"
	PrinterDevice  = "DEVICE"
	PrinterLAN     = "LAN"

	// DefaultStationName is the ticket's station when the outlet has no
	// station yet: everything goes to one kitchen screen, nothing prints.
	DefaultStationName = "Dapur"
)

// Order is the order a ticket belongs to, in the words the ticket freezes.
type Order struct {
	SaleID      string
	WarehouseID string
	QueueNo     int32
	OrderName   string
	OrderType   string // DINE_IN | TAKEAWAY | OJOL
	TableName   string // "4", "4 B"; "" = counter
	WaiterName  string
	ActorID     string
	ActorName   string
}

// Line is one dish of a send (or of a BATAL).
type Line struct {
	SaleItemID  string
	ProductID   string
	ProductName string
	CategoryID  string
	Qty         int32
	UnitName    string
	Options     []string
	Note        string
	Amount      int64 // BATAL: what the cancelled portions were worth
}

// Printable reports whether a station has a ticket printer.
func Printable(st *model.KitchenStation) bool {
	return st != nil && st.PrinterKind != PrinterNone
}

// router resolves a dish's station in one outlet.
type router struct {
	stations   []model.KitchenStation // active, in order
	byID       map[string]*model.KitchenStation
	byCategory map[string]string
	byProduct  map[string]string
}

// Stations lists an outlet's live stations in their order.
func Stations(tx *gorm.DB, warehouseID string) ([]model.KitchenStation, error) {
	var out []model.KitchenStation
	err := tx.Where("warehouse_id = ? AND active = ?", warehouseID, true).
		Order("sort_order, created_at, id").Find(&out).Error
	return out, err
}

func loadRouter(tx *gorm.DB, warehouseID string) (*router, error) {
	sts, err := Stations(tx, warehouseID)
	if err != nil {
		return nil, err
	}
	r := &router{stations: sts, byID: map[string]*model.KitchenStation{}, byCategory: map[string]string{}, byProduct: map[string]string{}}
	for i := range sts {
		r.byID[sts[i].ID] = &sts[i]
	}
	if len(sts) == 0 {
		return r, nil
	}
	var cats []model.KitchenStationCategory
	if err := tx.Where("warehouse_id = ?", warehouseID).Find(&cats).Error; err != nil {
		return nil, err
	}
	for _, c := range cats {
		r.byCategory[c.CategoryID] = c.StationID
	}
	var prods []model.KitchenStationProduct
	if err := tx.Where("warehouse_id = ?", warehouseID).Find(&prods).Error; err != nil {
		return nil, err
	}
	for _, p := range prods {
		r.byProduct[p.ProductID] = p.StationID
	}
	return r, nil
}

// station is where a dish goes: its own override, else its category's
// station, else the outlet's first station; nil when the outlet has none.
func (r *router) station(productID, categoryID string) *model.KitchenStation {
	if id, ok := r.byProduct[productID]; ok {
		if st := r.byID[id]; st != nil {
			return st
		}
	}
	if id, ok := r.byCategory[categoryID]; ok && categoryID != "" {
		if st := r.byID[id]; st != nil {
			return st
		}
	}
	if len(r.stations) > 0 {
		return &r.stations[0]
	}
	return nil
}

// StationFor is the station a dish goes to in an outlet (nil = none set up).
func StationFor(tx *gorm.DB, warehouseID, productID, categoryID string) (*model.KitchenStation, error) {
	r, err := loadRouter(tx, warehouseID)
	if err != nil {
		return nil, err
	}
	return r.station(productID, categoryID), nil
}

type group struct {
	st    *model.KitchenStation
	lines []Line
}

// groupLines splits lines by station, stations in their order (no station
// last), lines in the order given.
func groupLines(lines []Line, pick func(Line) *model.KitchenStation) []group {
	var out []group
	idx := map[string]int{}
	for _, l := range lines {
		st := pick(l)
		key := ""
		if st != nil {
			key = st.ID
		}
		i, ok := idx[key]
		if !ok {
			i = len(out)
			idx[key] = i
			out = append(out, group{st: st})
		}
		out[i].lines = append(out[i].lines, l)
	}
	sort.SliceStable(out, func(a, b int) bool {
		sa, sb := out[a].st, out[b].st
		if sa == nil || sb == nil {
			return sb == nil && sa != nil
		}
		if sa.SortOrder != sb.SortOrder {
			return sa.SortOrder < sb.SortOrder
		}
		return sa.CreatedAt.Before(sb.CreatedAt)
	})
	return out
}

// Fire writes the ORDER tickets of one send (every dish not sent before),
// one per station, in tx. Returns the tickets written.
func Fire(tx *gorm.DB, o Order, lines []Line, now time.Time) ([]model.KitchenTicket, error) {
	if len(lines) == 0 {
		return nil, nil
	}
	r, err := loadRouter(tx, o.WarehouseID)
	if err != nil {
		return nil, err
	}
	settings, err := common.GetKitchenSettings(ctxOf(tx), tx)
	if err != nil {
		return nil, err
	}
	var last struct{ N int32 }
	if err := tx.Model(&model.KitchenTicket{}).Select("COALESCE(MAX(round),0) AS n").
		Where("sale_id = ? AND kind = ?", o.SaleID, KindOrder).Scan(&last).Error; err != nil {
		return nil, err
	}
	round := last.N + 1
	groups := groupLines(lines, func(l Line) *model.KitchenStation { return r.station(l.ProductID, l.CategoryID) })
	out := make([]model.KitchenTicket, 0, len(groups))
	for i, g := range groups {
		// One send's tickets keep the stations' order on the screen (a
		// millisecond apart: "oldest first" stays stable).
		t := newTicket(o, g.st, KindOrder, now.Add(time.Duration(i)*time.Millisecond))
		t.Round = round
		if Printable(g.st) && settings.PrintOnSend {
			t.PrintState = PrintPending
		}
		if err := writeTicket(tx, &t, g.lines); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, nil
}

// Void writes the BATAL tickets for dishes the kitchen already had that were
// taken off (lines carry the qty taken off). Each goes to the station that
// had the dish (its latest order ticket), else where it would go now.
func Void(tx *gorm.DB, o Order, lines []Line, reason string, now time.Time) ([]model.KitchenTicket, error) {
	if len(lines) == 0 {
		return nil, nil
	}
	r, err := loadRouter(tx, o.WarehouseID)
	if err != nil {
		return nil, err
	}
	settings, err := common.GetKitchenSettings(ctxOf(tx), tx)
	if err != nil {
		return nil, err
	}
	// The station each dish was sent to.
	had := map[string]*model.KitchenStation{}
	noStation := map[string]bool{}
	cooked := map[string]bool{} // the latest order ticket with the dish was done
	itemIDs := make([]string, 0, len(lines))
	for _, l := range lines {
		if l.SaleItemID != "" {
			itemIDs = append(itemIDs, l.SaleItemID)
		}
	}
	if len(itemIDs) > 0 {
		type row struct {
			SaleItemID string  `gorm:"column:sale_item_id"`
			StationID  *string `gorm:"column:station_id"`
			Status     string  `gorm:"column:status"`
		}
		var rows []row
		if err := tx.Table("kitchen_ticket_lines AS l").
			Select("l.sale_item_id, t.station_id, t.status").
			Joins("JOIN kitchen_tickets t ON t.id = l.ticket_id").
			Where("t.sale_id = ? AND t.kind = ? AND l.sale_item_id IN ?", o.SaleID, KindOrder, itemIDs).
			Order("t.created_at, t.id").Scan(&rows).Error; err != nil {
			return nil, err
		}
		for _, rw := range rows {
			cooked[rw.SaleItemID] = rw.Status == StatusDone
			id := common.Deref(rw.StationID)
			if id == "" {
				noStation[rw.SaleItemID] = true
				delete(had, rw.SaleItemID)
				continue
			}
			if st := r.byID[id]; st != nil {
				had[rw.SaleItemID] = st
				delete(noStation, rw.SaleItemID)
			} else {
				// An archived station: read it, its tickets still name it.
				var st model.KitchenStation
				if err := tx.Where("id = ?", id).First(&st).Error; err == nil {
					had[rw.SaleItemID] = &st
				}
			}
		}
	}
	groups := groupLines(lines, func(l Line) *model.KitchenStation {
		if st, ok := had[l.SaleItemID]; ok {
			return st
		}
		if noStation[l.SaleItemID] && len(r.stations) == 0 {
			return nil
		}
		return r.station(l.ProductID, l.CategoryID)
	})
	reason = strings.TrimSpace(reason)
	if rs := []rune(reason); len(rs) > common.MaxVoidReasonLen {
		reason = string(rs[:common.MaxVoidReasonLen])
	}
	out := make([]model.KitchenTicket, 0, len(groups))
	for i, g := range groups {
		t := newTicket(o, g.st, KindVoid, now.Add(time.Duration(i)*time.Millisecond))
		t.Reason = reason
		if !t.OnScreen {
			t.Status = StatusDone
			t.DoneAt = &now
		}
		if Printable(g.st) && g.st.Active && settings.PrintVoid {
			t.PrintState = PrintPending
		}
		if err := writeTicket(tx, &t, g.lines); err != nil {
			return nil, err
		}
		for i, l := range g.lines {
			if cooked[l.SaleItemID] {
				if err := tx.Model(&model.KitchenTicketLine{}).Where("id = ?", t.Lines[i].ID).Update("cooked", true).Error; err != nil {
					return nil, err
				}
				t.Lines[i].Cooked = true
			}
		}
		out = append(out, t)
	}
	return out, nil
}

func newTicket(o Order, st *model.KitchenStation, kind string, now time.Time) model.KitchenTicket {
	t := model.KitchenTicket{
		WarehouseID: o.WarehouseID, SaleID: o.SaleID, StationName: DefaultStationName, Kind: kind, Round: 1,
		QueueNo: o.QueueNo, OrderName: o.OrderName, OrderType: o.OrderType, TableLabel: o.TableName,
		WaiterName: o.WaiterName, ActorName: o.ActorName, OnScreen: true, Status: StatusOpen,
		PrintState: PrintNone, CreatedAt: now, UpdatedAt: now,
	}
	if o.ActorID != "" {
		id := o.ActorID
		t.ActorUserID = &id
	}
	if st != nil {
		id := st.ID
		t.StationID = &id
		t.StationName = st.Name
		t.OnScreen = st.ShowOnScreen
	}
	return t
}

func writeTicket(tx *gorm.DB, t *model.KitchenTicket, lines []Line) error {
	if err := tx.Create(t).Error; err != nil {
		return err
	}
	for i, l := range lines {
		row := model.KitchenTicketLine{
			TicketID: t.ID, ProductName: l.ProductName, Qty: l.Qty, UnitName: l.UnitName,
			Options: strings.Join(l.Options, "\n"), Note: strings.TrimSpace(l.Note), SortOrder: int32(i), Amount: l.Amount,
		}
		if l.SaleItemID != "" {
			id := l.SaleItemID
			row.SaleItemID = &id
		}
		if l.ProductID != "" {
			id := l.ProductID
			row.ProductID = &id
		}
		if err := tx.Create(&row).Error; err != nil {
			return err
		}
		t.Lines = append(t.Lines, row)
	}
	return nil
}

// SplitOptions is the stored options column as a list.
func SplitOptions(s string) []string {
	if strings.TrimSpace(s) == "" {
		return nil
	}
	return strings.Split(s, "\n")
}

// ---- Di dapur / Siap / Diantar ----

// Order statuses (Sale.kitchen_status).
const (
	OrderNone      = ""
	OrderInKitchen = "IN_KITCHEN"
	OrderReady     = "READY"
	OrderServed    = "SERVED"
)

// Track is what the status of one order is read from.
type Track struct {
	Open     int
	Done     int
	LastDone time.Time
}

// StatusFrom reads an order's kitchen status from its screen tickets and
// when it was served: a ticket open = Di dapur; all done and served after the
// last one was done = Diantar; all done otherwise = Siap.
func StatusFrom(t Track, servedAt *time.Time) string {
	switch {
	case t.Open == 0 && t.Done == 0:
		return OrderNone
	case t.Open > 0:
		return OrderInKitchen
	case servedAt != nil && servedAt.Unix() >= t.LastDone.Unix(): // seconds: the API carries unix seconds
		return OrderServed
	}
	return OrderReady
}

// Tracks reads the order tickets on a kitchen screen of the given sales.
func Tracks(tx *gorm.DB, saleIDs []string) (map[string]Track, error) {
	out := map[string]Track{}
	if len(saleIDs) == 0 {
		return out, nil
	}
	var rows []model.KitchenTicket
	if err := tx.Select("sale_id, status, done_at").
		Where("sale_id IN ? AND kind = ? AND on_screen = ?", saleIDs, KindOrder, true).
		Find(&rows).Error; err != nil {
		return nil, err
	}
	for _, r := range rows {
		t := out[r.SaleID]
		if r.Status == StatusOpen {
			t.Open++
		} else {
			t.Done++
			if r.DoneAt != nil && r.DoneAt.After(t.LastDone) {
				t.LastDone = *r.DoneAt
			}
		}
		out[r.SaleID] = t
	}
	return out, nil
}

// Statuses reads the kitchen status of the given sales.
func Statuses(tx *gorm.DB, sales []model.Sale) (map[string]string, error) {
	ids := make([]string, 0, len(sales))
	for _, s := range sales {
		ids = append(ids, s.ID)
	}
	tr, err := Tracks(tx, ids)
	if err != nil {
		return nil, err
	}
	out := make(map[string]string, len(sales))
	for _, s := range sales {
		out[s.ID] = StatusFrom(tr[s.ID], s.ServedAt)
	}
	return out, nil
}

// ErrNotFound: no such ticket in this outlet.
var ErrNotFound = errors.New("kitchen: ticket not found")

// ctxOf is the transaction's context (Background when it carries none).
func ctxOf(tx *gorm.DB) context.Context {
	if tx.Statement != nil && tx.Statement.Context != nil {
		return tx.Statement.Context
	}
	return context.Background()
}
