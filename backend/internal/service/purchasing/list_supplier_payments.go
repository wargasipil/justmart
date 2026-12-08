package purchasing

import (
	"context"

	"connectrpc.com/connect"

	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// ListSupplierPayments is a purchase order's payment history, newest first.
// Payments made before the history existed are only in paid_amount.
func (p *PurchasePayments) ListSupplierPayments(
	ctx context.Context,
	req *connect.Request[purchasingifacev1.ListSupplierPaymentsRequest],
) (*connect.Response[purchasingifacev1.ListSupplierPaymentsResponse], error) {
	if req.Msg.PurchaseOrderId == "" {
		return nil, common.TokenError(connect.CodeInvalidArgument, "purchasing.po_required")
	}
	db := p.db.WithContext(ctx)
	limit, offset := common.NormPage(req.Msg.Limit, req.Msg.Offset)
	base := db.Model(&model.SupplierPayment{}).Where("purchase_order_id = ?", req.Msg.PurchaseOrderId)
	var total int64
	if err := base.Count(&total).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	var rows []model.SupplierPayment
	if err := db.Where("purchase_order_id = ?", req.Msg.PurchaseOrderId).
		Order("paid_at DESC, created_at DESC, id DESC").Offset(offset).Limit(limit).Find(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := make([]*purchasingifacev1.SupplierPayment, len(rows))
	for i, r := range rows {
		out[i] = &purchasingifacev1.SupplierPayment{
			Id:              r.ID,
			PurchaseOrderId: r.PurchaseOrderID,
			Amount:          r.Amount,
			AccountId:       common.Deref(r.AccountID),
			PaidAt:          r.PaidAt.Unix(),
			Note:            r.Note,
			UserId:          r.UserID,
			CreatedAt:       r.CreatedAt.Unix(),
		}
	}
	return connect.NewResponse(&purchasingifacev1.ListSupplierPaymentsResponse{Payments: out, Total: int32(total)}), nil
}
