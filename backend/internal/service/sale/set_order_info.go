package sale

import (
	"context"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// maxChannelRef bounds the platform's order number (Saluran penjualan, R9).
const maxChannelRef = 40

// SetOrderInfo sets a DRAFT order's type (Makan di sini / Bawa pulang / Ojol;
// UNSPECIFIED keeps the current one) and the name it is called by ("" clears
// it), the Kasir resto's order header (card R5). An order with no queue
// number gets the day's next one here, so the till shows "A-027" while the
// order is still being taken. A draft thrown away leaves its number unused
// (numbers are for calling a guest, not for counting sales). Restaurant only
// (the business gate refuses it elsewhere).
//
// Saluran penjualan (card R9): channel_id gives an ojol order its channel
// (GoFood ...), which makes it Ojol and re-prices every line for the channel;
// any other order type drops the channel (lines back to the Kasir prices).
// channel_ref is the platform's order number. A table's bill takes no channel.
func (s *SaleService) SetOrderInfo(
	ctx context.Context,
	req *connect.Request[posifacev1.SetOrderInfoRequest],
) (*connect.Response[posifacev1.SetOrderInfoResponse], error) {
	name := strings.TrimSpace(req.Msg.OrderName)
	if len([]rune(name)) > maxOrderName {
		return nil, errMaxLen("sale.order_name_too_long", "order_name", maxOrderName)
	}
	typ := ""
	if req.Msg.OrderType != posifacev1.OrderType_ORDER_TYPE_UNSPECIFIED {
		var ok bool
		if typ, ok = orderTypeToString(req.Msg.OrderType); !ok {
			return nil, errs.Invalid("sale.order_type_invalid", &errorifacev1.InvalidFieldErr{
				Field: "order_type", Rule: "allowed", Allowed: []string{orderTypeDineIn, orderTypeTakeaway, orderTypeOjol},
			})
		}
	}
	var ref *string
	if req.Msg.ChannelRef != nil {
		r := strings.TrimSpace(*req.Msg.ChannelRef)
		if len([]rune(r)) > maxChannelRef {
			return nil, errMaxLen("sale.channel_ref_too_long", "channel_ref", maxChannelRef)
		}
		ref = &r
	}
	now := time.Now()
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		sale, err := s.draftForUpdate(tx, req.Msg.SaleId)
		if err != nil {
			return err
		}
		updates := map[string]any{"order_name": name, "updated_at": now}
		newType := sale.OrderType
		if typ != "" {
			newType = typ
		}
		curCh := common.Deref(sale.ChannelID)
		newCh := curCh
		if req.Msg.ChannelId != nil {
			newCh = strings.TrimSpace(*req.Msg.ChannelId)
			if newCh != "" {
				newType = orderTypeOjol
			}
		}
		if newType != orderTypeOjol {
			newCh = ""
		}
		var ch *model.SalesChannel
		if newCh != "" {
			if sale.TableID != nil {
				return saleErr(connect.CodeFailedPrecondition, "sale.channel_on_table", &posifacev1.SaleServiceErr{
					Error: &posifacev1.SaleServiceErr_ChannelOnTable{ChannelOnTable: &posifacev1.ChannelOnTableErr{}},
				})
			}
			var c model.SalesChannel
			if err := tx.Where("id = ? AND warehouse_id = ? AND active = ? AND enabled = ?", newCh, common.Deref(sale.WarehouseID), true, true).
				Limit(1).Find(&c).Error; err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
			if c.ID == "" {
				// A channel archived or switched off since it was picked keeps
				// the order it is already on.
				if newCh != curCh {
					return errs.NotFound("channel.not_found", "channel", newCh, "")
				}
				if err := tx.Where("id = ?", newCh).First(&c).Error; err != nil {
					return connect.NewError(connect.CodeInternal, err)
				}
			}
			ch = &c
		}
		if newType != sale.OrderType || typ != "" {
			updates["order_type"] = newType
		}
		if newCh != curCh {
			if newCh == "" {
				updates["channel_id"] = nil
				updates["channel_name"] = ""
			} else {
				updates["channel_id"] = newCh
				updates["channel_name"] = ch.Name
			}
		}
		if newCh == "" {
			updates["channel_ref"] = ""
		} else if ref != nil {
			updates["channel_ref"] = *ref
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
		// A new channel (or none any more) re-prices the lines; a change of
		// type alone re-reads the totals (an ojol order has no service charge).
		if newCh != curCh {
			return repriceLines(tx, sale, ch)
		}
		if newType != sale.OrderType {
			return recomputeSaleTotals(tx, sale.ID)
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
