package kitchen

import (
	"context"

	"connectrpc.com/connect"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	kit "github.com/justmart/backend/internal/kitchen"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/sale"
)

// ListSaleTickets is one order's tickets, oldest first, with its kitchen
// status (the order page's Dapur section, a table's bill).
func (s *KitchenService) ListSaleTickets(
	ctx context.Context,
	req *connect.Request[posifacev1.ListSaleTicketsRequest],
) (*connect.Response[posifacev1.ListSaleTicketsResponse], error) {
	_, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	db := s.db.WithContext(ctx)
	var sl model.Sale
	if err := db.Where("id = ?", req.Msg.SaleId).First(&sl).Error; err != nil {
		return nil, common.TokenError(connect.CodeNotFound, "sale.not_found")
	}
	var rows []model.KitchenTicket
	if err := withLines(db).Where("sale_id = ? AND warehouse_id = ?", sl.ID, wh).Order("created_at, id").Find(&rows).Error; err != nil {
		return nil, internal(err)
	}
	tickets, err := ticketsToProto(db, rows)
	if err != nil {
		return nil, err
	}
	st, err := kit.Statuses(db, []model.Sale{sl})
	if err != nil {
		return nil, internal(err)
	}
	return connect.NewResponse(&posifacev1.ListSaleTicketsResponse{Tickets: tickets, Status: sale.KitchenStatusToProto(st[sl.ID])}), nil
}
