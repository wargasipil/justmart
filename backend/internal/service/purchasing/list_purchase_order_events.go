package purchasing

import (
	"context"

	"connectrpc.com/connect"

	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/history"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// ListPurchaseOrderEvents is a restock order's Riwayat (card HS1), newest
// first, paged. Whoever may open the order (proto roles) sees all of it.
func (p *PurchaseOrders) ListPurchaseOrderEvents(
	ctx context.Context,
	req *connect.Request[purchasingifacev1.ListPurchaseOrderEventsRequest],
) (*connect.Response[purchasingifacev1.ListPurchaseOrderEventsResponse], error) {
	db := p.db.WithContext(ctx)
	var n int64
	if err := db.Model(&model.PurchaseOrder{}).Where("id = ?", req.Msg.PurchaseOrderId).Count(&n).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if n == 0 {
		return nil, errPONotFound(req.Msg.PurchaseOrderId)
	}
	limit, offset := common.NormPage(req.Msg.Limit, req.Msg.Offset)
	events, total, err := history.List(db, history.DocPurchaseOrder, req.Msg.PurchaseOrderId, limit, offset)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return connect.NewResponse(&purchasingifacev1.ListPurchaseOrderEventsResponse{Events: events, Total: int32(total)}), nil
}
