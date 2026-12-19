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

// FinishTicket is the kitchen's ONE step: "Selesai" on an order ticket (when
// the order's last open ticket is done the order is Siap: the waiter's bell,
// the table card), "Oke" on a BATAL ticket. Finishing a finished ticket is a
// no-op (two screens may tap the same card).
func (s *KitchenService) FinishTicket(
	ctx context.Context,
	req *connect.Request[posifacev1.FinishTicketRequest],
) (*connect.Response[posifacev1.FinishTicketResponse], error) {
	caller, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	var out *posifacev1.KitchenTicket
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		t, err := findTicket(tx, wh, req.Msg.Id)
		if err != nil {
			return err
		}
		if t.Status == kit.StatusOpen {
			now := time.Now()
			if err := tx.Model(&model.KitchenTicket{}).Where("id = ? AND status = ?", t.ID, kit.StatusOpen).Updates(map[string]any{
				"status": kit.StatusDone, "done_at": now, "done_by_user_id": caller.UserID, "updated_at": now,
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
	return connect.NewResponse(&posifacev1.FinishTicketResponse{Ticket: out}), nil
}
