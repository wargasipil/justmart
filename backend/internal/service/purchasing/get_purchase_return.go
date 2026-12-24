package purchasing

import (
	"context"

	"connectrpc.com/connect"

	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
)

// GetPurchaseReturn returns one supplier return with its lines (names, lot
// numbers), the Penyelesaian figures and its settling rounds.
func (p *PurchaseReturns) GetPurchaseReturn(
	ctx context.Context,
	req *connect.Request[purchasingifacev1.GetPurchaseReturnRequest],
) (*connect.Response[purchasingifacev1.GetPurchaseReturnResponse], error) {
	if req.Msg.Id == "" {
		return nil, errIDRequired()
	}
	r, err := p.fullProto(ctx, req.Msg.Id)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&purchasingifacev1.GetPurchaseReturnResponse{PurchaseReturn: r}), nil
}
