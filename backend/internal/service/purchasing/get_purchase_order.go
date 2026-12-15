package purchasing

import (
	"context"

	"connectrpc.com/connect"

	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
)

func (p *PurchaseOrders) GetPurchaseOrder(
	ctx context.Context,
	req *connect.Request[purchasingifacev1.GetPurchaseOrderRequest],
) (*connect.Response[purchasingifacev1.GetPurchaseOrderResponse], error) {
	po, err := p.loadFull(ctx, req.Msg.Id)
	if err != nil {
		return nil, err
	}
	order, err := p.orderToProto(ctx, po)
	if err != nil {
		return nil, err
	}
	// The same display fields the list carries (line names + SKUs, warehouse
	// name, latest receipt), so the order's page needs no second lookup.
	if err := p.enrichList(ctx, []*purchasingifacev1.PurchaseOrder{order}); err != nil {
		return nil, err
	}
	return connect.NewResponse(&purchasingifacev1.GetPurchaseOrderResponse{Order: order}), nil
}
