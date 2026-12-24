package purchasing

import (
	"context"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/history"
	"github.com/justmart/backend/internal/service/common"
)

func (p *PurchaseOrders) SendPurchaseOrder(
	ctx context.Context,
	req *connect.Request[purchasingifacev1.SendPurchaseOrderRequest],
) (*connect.Response[purchasingifacev1.SendPurchaseOrderResponse], error) {
	err := p.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		po, err := p.lockByID(tx, req.Msg.Id)
		if err != nil {
			return err
		}
		if po.Status != poStatusDraft {
			return errNotSendable(po)
		}
		now := time.Now()
		if err := tx.Model(po).Updates(map[string]any{
			"status":  poStatusSent,
			"sent_at": now,
		}).Error; err != nil {
			return err
		}
		if err := enqueuePOChanged(tx, po.ID); err != nil {
			return err
		}
		var supplier string
		_ = tx.Table("suppliers").Select("name").Where("id = ?", po.SupplierID).Limit(1).Scan(&supplier).Error
		return recordPO(ctx, tx, po.ID, history.POSent, history.D{"supplier": supplier, "total": po.OrderedTotal})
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
	return connect.NewResponse(&purchasingifacev1.SendPurchaseOrderResponse{Order: order}), nil
}
