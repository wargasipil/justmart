package purchasing

import (
	"context"
	"strings"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/history"
	"github.com/justmart/backend/internal/service/common"
)

func (p *PurchaseOrders) VoidPurchaseOrder(
	ctx context.Context,
	req *connect.Request[purchasingifacev1.VoidPurchaseOrderRequest],
) (*connect.Response[purchasingifacev1.VoidPurchaseOrderResponse], error) {
	err := p.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		po, err := p.lockByID(tx, req.Msg.Id)
		if err != nil {
			return err
		}
		if po.Status != poStatusDraft && po.Status != poStatusSent {
			return errNotVoidable(po)
		}
		if err := tx.Model(po).Update("status", poStatusVoided).Error; err != nil {
			return err
		}
		if err := enqueuePOChanged(tx, po.ID); err != nil {
			return err
		}
		return recordPO(ctx, tx, po.ID, history.POVoided, history.D{"reason": strings.TrimSpace(req.Msg.Reason), "status": po.Status})
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	full, err := p.loadFull(ctx, req.Msg.Id)
	if err != nil {
		return nil, err
	}
	order, err := p.orderToProto(ctx, full)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&purchasingifacev1.VoidPurchaseOrderResponse{Order: order}), nil
}
