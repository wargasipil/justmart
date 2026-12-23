package kitchen

import (
	"context"
	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"net"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/auth"
	kit "github.com/justmart/backend/internal/kitchen"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/sale"
)

const (
	maxStationName = 30
	maxStations    = 20
	maxPrinterText = 120
)

// scope is the caller and the outlet (active warehouse) it works in.
func (s *KitchenService) scope(ctx context.Context) (auth.Principal, string, error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return caller, "", err
	}
	wh, err := common.ResolveWarehouse(ctx, s.db, caller)
	return caller, wh, err
}

func internal(err error) error { return connect.NewError(connect.CodeInternal, err) }

// stationInput is a Create/UpdateStation request, checked.
type stationInput struct {
	name, kind, device, printerName, address string
	screen                                   bool
	categories                               []string
}

func kindFromProto(k posifacev1.StationPrinterKind) string {
	switch k {
	case posifacev1.StationPrinterKind_STATION_PRINTER_KIND_RECEIPT:
		return kit.PrinterReceipt
	case posifacev1.StationPrinterKind_STATION_PRINTER_KIND_DEVICE:
		return kit.PrinterDevice
	case posifacev1.StationPrinterKind_STATION_PRINTER_KIND_LAN:
		return kit.PrinterLAN
	}
	return kit.PrinterNone
}

func kindToProto(k string) posifacev1.StationPrinterKind {
	switch k {
	case kit.PrinterReceipt:
		return posifacev1.StationPrinterKind_STATION_PRINTER_KIND_RECEIPT
	case kit.PrinterDevice:
		return posifacev1.StationPrinterKind_STATION_PRINTER_KIND_DEVICE
	case kit.PrinterLAN:
		return posifacev1.StationPrinterKind_STATION_PRINTER_KIND_LAN
	}
	return posifacev1.StationPrinterKind_STATION_PRINTER_KIND_UNSPECIFIED
}

// checkStation trims and checks a station's fields. A LAN address without a
// port gets the ESC/POS default 9100.
func checkStation(tx *gorm.DB, in *stationInput) error {
	in.name = strings.Join(strings.Fields(in.name), " ")
	if in.name == "" {
		return errs.Required("kitchen.name_required", "name")
	}
	if len([]rune(in.name)) > maxStationName {
		return errs.Invalid("kitchen.name_too_long", &errorifacev1.InvalidFieldErr{Field: "name", Rule: "max_len", Max: maxStationName})
	}
	in.device = strings.TrimSpace(in.device)
	in.printerName = strings.TrimSpace(in.printerName)
	in.address = strings.TrimSpace(in.address)
	for _, v := range []string{in.device, in.printerName, in.address} {
		if len(v) > maxPrinterText {
			return errPrinterTooLong()
		}
	}
	switch in.kind {
	case kit.PrinterNone, kit.PrinterReceipt:
		in.device, in.printerName, in.address = "", "", ""
	case kit.PrinterDevice:
		in.address = ""
		if in.device == "" && in.printerName == "" {
			return errs.Required("kitchen.printer_required", "printer")
		}
	case kit.PrinterLAN:
		in.device, in.printerName = "", ""
		if in.address == "" {
			return errs.Required("kitchen.printer_required", "printer")
		}
		if !strings.Contains(in.address, ":") {
			in.address += ":9100"
		}
		host, port, err := net.SplitHostPort(in.address)
		if err != nil || host == "" || port == "" {
			return errs.Invalid("kitchen.address_invalid", &errorifacev1.InvalidFieldErr{Field: "printer", Rule: "format", Value: in.address})
		}
	}
	seen := map[string]bool{}
	var cats []string
	for _, c := range in.categories {
		c = strings.TrimSpace(c)
		if c == "" || seen[c] {
			continue
		}
		seen[c] = true
		cats = append(cats, c)
	}
	if len(cats) > 0 {
		var n int64
		if err := tx.Model(&model.Category{}).Where("id IN ?", cats).Count(&n).Error; err != nil {
			return internal(err)
		}
		if int(n) != len(cats) {
			return errs.Common(connect.CodeInvalidArgument, "kitchen.category_invalid", &errorifacev1.CommonErr{Error: &errorifacev1.CommonErr_NotFound{
				NotFound: &errorifacev1.NotFoundErr{Entity: "category"},
			}})
		}
	}
	in.categories = cats
	return nil
}

// nameTaken: another live station of the outlet has this name (any case).
func nameTaken(tx *gorm.DB, wh, name, id string) (bool, error) {
	q := tx.Model(&model.KitchenStation{}).Where("warehouse_id = ? AND active = ? AND lower(name) = lower(?)", wh, true, name)
	if id != "" {
		q = q.Where("id <> ?", id)
	}
	var n int64
	err := q.Count(&n).Error
	return n > 0, err
}

// setCategories routes exactly cats to station st (taking them from any
// other station of the outlet); the station's other categories go back to
// the default.
func setCategories(tx *gorm.DB, wh, st string, cats []string) error {
	if err := tx.Where("warehouse_id = ? AND station_id = ?", wh, st).Delete(&model.KitchenStationCategory{}).Error; err != nil {
		return internal(err)
	}
	if len(cats) == 0 {
		return nil
	}
	if err := tx.Where("warehouse_id = ? AND category_id IN ?", wh, cats).Delete(&model.KitchenStationCategory{}).Error; err != nil {
		return internal(err)
	}
	for _, c := range cats {
		if err := tx.Create(&model.KitchenStationCategory{WarehouseID: wh, CategoryID: c, StationID: st}).Error; err != nil {
			return internal(err)
		}
	}
	return nil
}

// findStation is a live station of the outlet.
func findStation(tx *gorm.DB, wh, id string) (*model.KitchenStation, error) {
	var st model.KitchenStation
	err := tx.Where("id = ? AND warehouse_id = ? AND active = ?", id, wh, true).First(&st).Error
	if err == gorm.ErrRecordNotFound {
		return nil, errs.NotFound("kitchen.station_not_found", "kitchen_station", id, "")
	}
	if err != nil {
		return nil, internal(err)
	}
	return &st, nil
}

// stationView is a station with its categories and open tickets.
func stationView(tx *gorm.DB, st *model.KitchenStation) (*posifacev1.KitchenStation, error) {
	all, err := stationsView(tx, st.WarehouseID, []model.KitchenStation{*st})
	if err != nil {
		return nil, err
	}
	return all[0], nil
}

func stationsView(tx *gorm.DB, wh string, sts []model.KitchenStation) ([]*posifacev1.KitchenStation, error) {
	var cats []model.KitchenStationCategory
	if err := tx.Where("warehouse_id = ?", wh).Find(&cats).Error; err != nil {
		return nil, internal(err)
	}
	type cnt struct {
		StationID string `gorm:"column:station_id"`
		N         int32  `gorm:"column:n"`
	}
	var open []cnt
	if err := tx.Model(&model.KitchenTicket{}).Select("station_id, COUNT(*) AS n").
		Where("warehouse_id = ? AND status = ? AND on_screen = ? AND station_id IS NOT NULL", wh, kit.StatusOpen, true).
		Group("station_id").Scan(&open).Error; err != nil {
		return nil, internal(err)
	}
	openBy := map[string]int32{}
	for _, c := range open {
		openBy[c.StationID] = c.N
	}
	out := make([]*posifacev1.KitchenStation, 0, len(sts))
	for _, st := range sts {
		v := &posifacev1.KitchenStation{
			Id: st.ID, Name: st.Name, SortOrder: st.SortOrder, PrinterKind: kindToProto(st.PrinterKind),
			PrinterDeviceId: st.PrinterDeviceID, PrinterName: st.PrinterName, PrinterAddress: st.PrinterAddress,
			ShowOnScreen: st.ShowOnScreen, OpenTickets: openBy[st.ID], CategoryIds: []string{},
		}
		for _, c := range cats {
			if c.StationID == st.ID {
				v.CategoryIds = append(v.CategoryIds, c.CategoryID)
			}
		}
		out = append(out, v)
	}
	return out, nil
}

// ---- tickets ----

func unix(t *time.Time) int64 {
	if t == nil {
		return 0
	}
	return t.Unix()
}

func ticketStatusToProto(s string) posifacev1.TicketStatus {
	if s == kit.StatusDone {
		return posifacev1.TicketStatus_TICKET_STATUS_DONE
	}
	return posifacev1.TicketStatus_TICKET_STATUS_OPEN
}

func printStateToProto(s string) posifacev1.TicketPrintState {
	switch s {
	case kit.PrintPending, kit.PrintPrinting:
		return posifacev1.TicketPrintState_TICKET_PRINT_STATE_PENDING
	case kit.PrintPrinted:
		return posifacev1.TicketPrintState_TICKET_PRINT_STATE_PRINTED
	case kit.PrintFailed:
		return posifacev1.TicketPrintState_TICKET_PRINT_STATE_FAILED
	}
	return posifacev1.TicketPrintState_TICKET_PRINT_STATE_NONE
}

// ticketsToProto converts tickets (lines preloaded), with who finished them.
func ticketsToProto(tx *gorm.DB, ts []model.KitchenTicket) ([]*posifacev1.KitchenTicket, error) {
	ids := map[string]bool{}
	for _, t := range ts {
		if t.DoneByUserID != nil {
			ids[*t.DoneByUserID] = true
		}
	}
	names := map[string]string{}
	if len(ids) > 0 {
		list := make([]string, 0, len(ids))
		for id := range ids {
			list = append(list, id)
		}
		type row struct {
			ID   string `gorm:"column:id"`
			Name string `gorm:"column:name"`
		}
		var rows []row
		if err := tx.Table("users").Select("id, name").Where("id IN ?", list).Scan(&rows).Error; err != nil {
			return nil, internal(err)
		}
		for _, r := range rows {
			names[r.ID] = r.Name
		}
	}
	out := make([]*posifacev1.KitchenTicket, 0, len(ts))
	for _, t := range ts {
		kind := posifacev1.TicketKind_TICKET_KIND_ORDER
		if t.Kind == kit.KindVoid {
			kind = posifacev1.TicketKind_TICKET_KIND_VOID
		}
		v := &posifacev1.KitchenTicket{
			Id: t.ID, SaleId: t.SaleID, StationId: common.Deref(t.StationID), StationName: t.StationName, Kind: kind,
			Round: t.Round, QueueNo: t.QueueNo, OrderName: t.OrderName, OrderType: sale.OrderTypeToProto(t.OrderType),
			TableName: t.TableLabel, WaiterName: t.WaiterName, ActorName: t.ActorName, Reason: t.Reason,
			Status: ticketStatusToProto(t.Status), CreatedAt: t.CreatedAt.Unix(), DoneAt: unix(t.DoneAt),
			DoneByName: names[common.Deref(t.DoneByUserID)], PrintState: printStateToProto(t.PrintState),
			PrintError: t.PrintError, PrintedAt: unix(t.PrintedAt), PrintCount: t.PrintCount, OnScreen: t.OnScreen,
			Lines: []*posifacev1.KitchenTicketLine{},
		}
		for _, l := range t.Lines {
			opts := kit.SplitOptions(l.Options)
			if opts == nil {
				opts = []string{}
			}
			v.Lines = append(v.Lines, &posifacev1.KitchenTicketLine{
				Id: l.ID, SaleItemId: common.Deref(l.SaleItemID), ProductName: l.ProductName, Qty: l.Qty,
				UnitName: l.UnitName, Options: opts, Note: l.Note, Struck: l.Struck, Amount: l.Amount, Cooked: l.Cooked,
			})
		}
		out = append(out, v)
	}
	return out, nil
}

func withLines(tx *gorm.DB) *gorm.DB {
	return tx.Preload("Lines", func(q *gorm.DB) *gorm.DB { return q.Order("sort_order, id") })
}

// findTicket is a ticket of the outlet, with its lines.
func findTicket(tx *gorm.DB, wh, id string) (*model.KitchenTicket, error) {
	var t model.KitchenTicket
	err := withLines(tx).Where("id = ? AND warehouse_id = ?", id, wh).First(&t).Error
	if err == gorm.ErrRecordNotFound {
		return nil, errTicketNotFound(id)
	}
	if err != nil {
		return nil, internal(err)
	}
	return &t, nil
}

// ticketView reads one ticket back as the API returns it.
func ticketView(tx *gorm.DB, wh, id string) (*posifacev1.KitchenTicket, error) {
	t, err := findTicket(tx, wh, id)
	if err != nil {
		return nil, err
	}
	out, err := ticketsToProto(tx, []model.KitchenTicket{*t})
	if err != nil {
		return nil, err
	}
	return out[0], nil
}

func settingsToProto(s common.KitchenSettings) *posifacev1.KitchenSettings {
	return &posifacev1.KitchenSettings{PrintOnSend: s.PrintOnSend, PrintVoid: s.PrintVoid, WarnMinutes: s.WarnMin, LateMinutes: s.LateMin}
}
