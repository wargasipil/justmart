package purchasing

import (
	"context"

	"connectrpc.com/connect"

	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/history"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// ListPurchaseReturnEvents is a supplier return's Riwayat (card HS1): created,
// dikirim, each settlement round, selesai, batal; newest first, paged.
func (p *PurchaseReturns) ListPurchaseReturnEvents(
	ctx context.Context,
	req *connect.Request[purchasingifacev1.ListPurchaseReturnEventsRequest],
) (*connect.Response[purchasingifacev1.ListPurchaseReturnEventsResponse], error) {
	db := p.db.WithContext(ctx)
	var n int64
	if err := db.Model(&model.PurchaseReturn{}).Where("id = ?", req.Msg.PurchaseReturnId).Count(&n).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if n == 0 {
		return nil, errReturnNotFound(req.Msg.PurchaseReturnId)
	}
	limit, offset := common.NormPage(req.Msg.Limit, req.Msg.Offset)
	events, total, err := history.List(db, history.DocSupplierReturn, req.Msg.PurchaseReturnId, limit, offset)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return connect.NewResponse(&purchasingifacev1.ListPurchaseReturnEventsResponse{Events: events, Total: int32(total)}), nil
}
