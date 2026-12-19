package kitchen

import (
	"context"
	"errors"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// StrikeLine strikes a dish on a ticket (the cook tapped it: done) or brings
// it back. The ticket stays open until "Selesai".
func (s *KitchenService) StrikeLine(
	ctx context.Context,
	req *connect.Request[posifacev1.StrikeLineRequest],
) (*connect.Response[posifacev1.StrikeLineResponse], error) {
	_, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	var out *posifacev1.KitchenTicket
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var line model.KitchenTicketLine
		if err := tx.Where("id = ?", req.Msg.LineId).First(&line).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return common.TokenError(connect.CodeNotFound, "kitchen.ticket_not_found")
			}
			return internal(err)
		}
		if _, err := findTicket(tx, wh, line.TicketID); err != nil {
			return err
		}
		if err := tx.Model(&model.KitchenTicketLine{}).Where("id = ?", line.ID).Update("struck", req.Msg.Struck).Error; err != nil {
			return internal(err)
		}
		v, err := ticketView(tx, wh, line.TicketID)
		out = v
		return err
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&posifacev1.StrikeLineResponse{Ticket: out}), nil
}
