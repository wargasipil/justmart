package sale

import (
	"context"
	"errors"

	"connectrpc.com/connect"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
)

func (s *SaleService) GetSale(
	ctx context.Context,
	req *connect.Request[posifacev1.GetSaleRequest],
) (*connect.Response[posifacev1.GetSaleResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	sale, err := s.loadFull(ctx, req.Msg.Id)
	if err != nil {
		return nil, err
	}
	// Cashiers may only open their own sale; managers (OWNER/PHARMACIST) any.
	// An open order is shared (card R8): a table's bill or an order already
	// sent to the kitchen, still DRAFT, belongs to the floor, so any till may
	// add to it, take a dish off (BATAL) or take its payment.
	if (caller.Role == "CASHIER" || caller.Role == "APOTEKER") && sale.CashierUserID != caller.UserID && !sharedOpenOrder(sale) {
		return nil, connect.NewError(connect.CodePermissionDenied,
			errors.New("can only view own sale"))
	}
	out, err := s.fullToProto(ctx, sale)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&posifacev1.GetSaleResponse{Sale: out}), nil
}

// sharedOpenOrder: a DRAFT on a table or sent to the kitchen (see GetSale).
func sharedOpenOrder(sale *model.Sale) bool {
	return sale.Status == saleStatusDraft && (sale.TableID != nil || sale.SentAt != nil)
}
