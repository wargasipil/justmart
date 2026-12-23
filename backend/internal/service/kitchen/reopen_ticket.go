package kitchen

import (
	"context"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	kit "github.com/justmart/backend/internal/kitchen"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// ReopenTicket puts a ticket finished by mistake back on the kitchen screen
// ("Selesai tadi" > Kembalikan); its order is Di dapur again.
func (s *KitchenService) ReopenTicket(
	ctx context.Context,
	req *connect.Request[posifacev1.ReopenTicketRequest],
) (*connect.Response[posifacev1.ReopenTicketResponse], error) {
	_, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	var out *posifacev1.KitchenTicket
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		t, err := findTicket(tx, wh, req.Msg.Id)
		if err != nil {
			return err
		}
		if !t.OnScreen {
			return kitchenErr(connect.CodeFailedPrecondition, "kitchen.not_on_screen", &posifacev1.KitchenServiceErr{
				Error: &posifacev1.KitchenServiceErr_NotOnScreen{NotOnScreen: &posifacev1.TicketNotOnScreenErr{TicketId: t.ID}},
			})
		}
		if t.Status == kit.StatusDone {
			if err := tx.Model(&model.KitchenTicket{}).Where("id = ?", t.ID).Updates(map[string]any{
				"status": kit.StatusOpen, "done_at": nil, "done_by_user_id": nil, "updated_at": time.Now(),
			}).Error; err != nil {
				return internal(err)
			}
		}
		v, err := ticketView(tx, wh, t.ID)
		out = v
		return err
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&posifacev1.ReopenTicketResponse{Ticket: out}), nil
}
