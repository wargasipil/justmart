package sale

import (
	"context"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// maxOrderName bounds the name an order is called by.
const maxOrderName = 60

// SendSale sends a DRAFT to the kitchen unpaid ("Kirim ke dapur", the
// restaurant's Bayar nanti flow, card R3). The first send stamps sent_at
// (the order waits from then) and gives it the day's queue number; a later
// send (more dishes added) keeps both. A sent order is listed by
// ListOpenOrders until it is paid with CompleteSale, and the draft sweeper
// never deletes it. Restaurant only (the business gate refuses it in other
// shops).
func (s *SaleService) SendSale(
	ctx context.Context,
	req *connect.Request[posifacev1.SendSaleRequest],
) (*connect.Response[posifacev1.SendSaleResponse], error) {
	name := strings.TrimSpace(req.Msg.OrderName)
	if len([]rune(name)) > maxOrderName {
		return nil, common.TokenError(connect.CodeInvalidArgument, "sale.order_name_too_long")
	}
	now := time.Now()
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		sale, err := s.draftForWrite(ctx, tx, req.Msg.SaleId)
		if err != nil {
			return err
		}
		var n int64
		if err := tx.Model(&model.SaleItem{}).Where("sale_id = ?", sale.ID).Count(&n).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if n == 0 {
			return common.TokenError(connect.CodeFailedPrecondition, "sale.cart_empty")
		}
		updates := map[string]any{"updated_at": now}
		if sale.SentAt == nil {
			updates["sent_at"] = now
		}
		if sale.QueueNo == 0 {
			q, err := common.NextQueueNo(tx, common.Deref(sale.WarehouseID), now)
			if err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
			updates["queue_no"] = q
		}
		if name != "" {
			updates["order_name"] = name
		}
		if err := tx.Model(sale).Updates(updates).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		// Kasir resto (card R5): the kitchen gets the dishes it has not had.
		if q, ok := updates["queue_no"].(int32); ok {
			sale.QueueNo = q
		}
		if name != "" {
			sale.OrderName = name
		}
		return fireKitchen(tx, sale, caller.UserID, false, now)
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	sale, err := s.loadFull(ctx, req.Msg.SaleId)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&posifacev1.SendSaleResponse{Sale: saleToProto(sale)}), nil
}
