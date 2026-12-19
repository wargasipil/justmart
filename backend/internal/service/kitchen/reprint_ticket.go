package kitchen

import (
	"context"
	"errors"

	"connectrpc.com/connect"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	kit "github.com/justmart/backend/internal/kitchen"
	"github.com/justmart/backend/internal/service/common"
)

// ReprintTicket prints a ticket again now on its station's printer ("Cetak
// ulang", marked CETAK ULANG on paper when it printed before). A station with
// no printer is kitchen.no_printer; a printer that does not answer is
// kitchen.print_failed (Unavailable), and the ticket says FAILED.
func (s *KitchenService) ReprintTicket(
	ctx context.Context,
	req *connect.Request[posifacev1.ReprintTicketRequest],
) (*connect.Response[posifacev1.ReprintTicketResponse], error) {
	_, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	db := s.db.WithContext(ctx)
	if _, err := findTicket(db, wh, req.Msg.Id); err != nil {
		return nil, err
	}
	if perr := s.printer.Reprint(ctx, req.Msg.Id); perr != nil {
		if errors.Is(perr, kit.ErrNoPrinter) {
			return nil, common.TokenError(connect.CodeFailedPrecondition, "kitchen.no_printer")
		}
		return nil, common.TokenError(connect.CodeUnavailable, "kitchen.print_failed")
	}
	v, err := ticketView(db, wh, req.Msg.Id)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&posifacev1.ReprintTicketResponse{Ticket: v}), nil
}
