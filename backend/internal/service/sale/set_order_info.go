package sale

import (
	"context"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// SetOrderInfo sets a DRAFT order's type (Makan di sini / Bawa pulang / Ojol;
// UNSPECIFIED keeps the current one) and the name it is called by ("" clears
// it), the Kasir resto's order header (card R5). An order with no queue
// number gets the day's next one here, so the till shows "A-027" while the
// order is still being taken. A draft thrown away leaves its number unused
// (numbers are for calling a guest, not for counting sales). Restaurant only
// (the business gate refuses it elsewhere).
func (s *SaleService) SetOrderInfo(
	ctx context.Context,
	req *connect.Request[posifacev1.SetOrderInfoRequest],
) (*connect.Response[posifacev1.SetOrderInfoResponse], error) {
	name := strings.TrimSpace(req.Msg.OrderName)
	if len([]rune(name)) > maxOrderName {
		return nil, common.TokenError(connect.CodeInvalidArgument, "sale.order_name_too_long")
	}
	typ := ""
	if req.Msg.OrderType != posifacev1.OrderType_ORDER_TYPE_UNSPECIFIED {
		var ok bool
		if typ, ok = orderTypeToString(req.Msg.OrderType); !ok {
			return nil, common.TokenError(connect.CodeInvalidArgument, "sale.order_type_invalid")
		}
	}
	now := time.Now()
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		sale, err := s.draftForUpdate(tx, req.Msg.SaleId)
		if err != nil {
			return err
		}
		updates := map[string]any{"order_name": name, "updated_at": now}
		if typ != "" {
			updates["order_type"] = typ
		}
		if sale.QueueNo == 0 {
			q, err := common.NextQueueNo(tx, common.Deref(sale.WarehouseID), now)
			if err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
			updates["queue_no"] = q
		}
		if err := tx.Model(&model.Sale{}).Where("id = ?", sale.ID).Updates(updates).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		return nil
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	sale, err := s.loadFull(ctx, req.Msg.SaleId)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&posifacev1.SetOrderInfoResponse{Sale: saleToProto(sale)}), nil
}
