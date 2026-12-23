package kitchen

import (
	"connectrpc.com/connect"
	"gorm.io/gorm"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
)

// The Dapur service's typed errors (docs/errors.md, card E5). The token stays
// the Connect message; the detail is KitchenServiceErr or a shared CommonErr.
// Field names follow the token catalog (name, printer, minutes).

func kitchenErr(code connect.Code, token string, e *posifacev1.KitchenServiceErr) *connect.Error {
	return errs.New(code, token, e)
}

func errStationNameTaken(tx *gorm.DB, wh, name, except string) *connect.Error {
	var st model.KitchenStation
	q := tx.Select("id", "name").Where("warehouse_id = ? AND active = ? AND lower(name) = lower(?)", wh, true, name)
	if except != "" {
		q = q.Where("id <> ?", except)
	}
	_ = q.Limit(1).Find(&st).Error
	return errs.Taken("kitchen.name_taken", "kitchen_station", "name", name, st.ID, st.Name)
}

func errTicketNotFound(id string) *connect.Error {
	return errs.NotFound("kitchen.ticket_not_found", "kitchen_ticket", id, "")
}

func errSaleNotFound(id string) *connect.Error {
	return errs.NotFound("sale.not_found", "sale", id, "")
}

func errPrinterTooLong() *connect.Error {
	return errs.Invalid("kitchen.printer_invalid", &errorifacev1.InvalidFieldErr{Field: "printer", Rule: "max_len", Max: maxPrinterText})
}

// stationNameOf is a ticket's station, best-effort.
func stationNameOf(tx *gorm.DB, ticketID string) string {
	var t model.KitchenTicket
	_ = tx.Select("id", "station_name").Where("id = ?", ticketID).Limit(1).Find(&t).Error
	return t.StationName
}
