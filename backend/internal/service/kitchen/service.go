// Package kitchen implements pos_iface.v1.KitchenService (Dapur, card R8;
// mockups resto_kitchen_1 + resto_settings_1): the outlet's stations and
// their routing, the kitchen settings, the kitchen screen's tickets (Selesai,
// strike a dish, Cetak ulang), the orders ready to take out (Siap -> Diantar)
// and the void log. The tickets themselves are written by SaleService in the
// send's own transaction (internal/kitchen). Restaurant only (business/gate.go).
//
// One RPC per file; helpers.go holds the shared rules and the read model.
package kitchen

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"

	"github.com/justmart/backend/internal/config"
	kit "github.com/justmart/backend/internal/kitchen"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/printer"
	"github.com/justmart/backend/internal/service/common"
)

type KitchenService struct {
	db         *gorm.DB
	printer    *kit.Printer
	dispatcher *common.PrintDispatcher
}

// NewKitchenService builds the service and its ticket printer. Stations print
// through the shop's own print setup: RECEIPT and DEVICE go through the same
// dispatcher as receipts (connector / usb / tcp), LAN straight to host:port.
func NewKitchenService(db *gorm.DB, printerCfg config.Printer) *KitchenService {
	d := common.NewPrintDispatcher(printerCfg)
	s := &KitchenService{db: db}
	s.printer = kit.NewPrinter(db, dispatchVia(db, d, ""), kit.ReceiptWidth(db, printerCfg.Width))
	s.dispatcher = d
	return s
}

// SetConnector wires the print connector (like SaleService.SetConnector).
func (s *KitchenService) SetConnector(connectorCfg config.Connector, pusher common.ConnectorPusher) {
	s.dispatcher.SetConnector(connectorCfg, pusher)
	s.printer.SetDispatch(dispatchVia(s.db, s.dispatcher, connectorCfg.Mode))
}

// Printer is the background ticket printer (App.Run starts it).
func (s *KitchenService) Printer() *kit.Printer { return s.printer }

// SetDispatch replaces how tickets reach a printer (tests).
func (s *KitchenService) SetDispatch(d kit.Dispatch) { s.printer.SetDispatch(d) }

func dispatchVia(db *gorm.DB, d *common.PrintDispatcher, mode string) kit.Dispatch {
	return func(ctx context.Context, st *model.KitchenStation, payload []byte, jobID string) error {
		switch st.PrinterKind {
		case kit.PrinterLAN:
			return printer.DispatchTCP(st.PrinterAddress, payload, 5*time.Second)
		case kit.PrinterDevice:
			if mode != "connector" && mode != "usb" {
				return errors.New("printer on a connector needs connector.mode connector or usb")
			}
			return d.Dispatch(ctx, db, st.PrinterDeviceID, st.PrinterName, payload, jobID)
		case kit.PrinterReceipt:
			if err := d.EnsureConfigured(); err != nil {
				return err
			}
			return d.Dispatch(ctx, db, "", "", payload, jobID)
		}
		return kit.ErrNoPrinter
	}
}
