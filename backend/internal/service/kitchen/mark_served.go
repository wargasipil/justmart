package kitchen

import (
	"context"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/history"
	kit "github.com/justmart/backend/internal/kitchen"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/sale"
)

// MarkServed: the waiter took a Siap order to the guest ("Antar" -> Diantar).
// Only a Siap order (kitchen.not_ready): Di dapur is still cooking, and a
// later round makes it Di dapur again until that one is done too.
func (s *KitchenService) MarkServed(
	ctx context.Context,
	req *connect.Request[posifacev1.MarkServedRequest],
) (*connect.Response[posifacev1.MarkServedResponse], error) {
	_, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var sl model.Sale
		if err := common.RowLock(tx).Where("id = ? AND warehouse_id = ?", req.Msg.SaleId, wh).First(&sl).Error; err != nil {
			return errSaleNotFound(req.Msg.SaleId)
		}
		st, err := kit.Statuses(tx, []model.Sale{sl})
		if err != nil {
			return internal(err)
		}
		if st[sl.ID] != kit.OrderReady {
			return kitchenErr(connect.CodeFailedPrecondition, "kitchen.not_ready", &posifacev1.KitchenServiceErr{
				Error: &posifacev1.KitchenServiceErr_NotReady{NotReady: &posifacev1.OrderNotReadyErr{SaleId: sl.ID, OrderName: sl.OrderName}},
			})
		}
		if err := tx.Model(&model.Sale{}).Where("id = ?", sl.ID).Update("served_at", time.Now()).Error; err != nil {
			return err
		}
		return history.Record(ctx, tx, history.DocSale, sl.ID, history.SaleServed, nil)
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&posifacev1.MarkServedResponse{Status: sale.KitchenStatusToProto(kit.OrderServed)}), nil
}
