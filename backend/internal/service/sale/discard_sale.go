package sale

import (
	"context"
	"errors"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// DiscardSale hard-deletes a DRAFT sale + its items so an abandoned cart leaves
// no trace. Safe: a DRAFT has no stock_movements and no sale_no.
func (s *SaleService) DiscardSale(
	ctx context.Context,
	req *connect.Request[posifacev1.DiscardSaleRequest],
) (*connect.Response[posifacev1.DiscardSaleResponse], error) {
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var sale model.Sale
		if err := common.RowLock(tx).
			Where("id = ?", req.Msg.SaleId).First(&sale).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return errSaleNotFound(req.Msg.SaleId)
			}
			return connect.NewError(connect.CodeInternal, err)
		}
		if sale.Status != saleStatusDraft {
			return errNotDraft(&sale)
		}
		// An open order ("Bayar nanti") was sent to the kitchen and is owed:
		// it is not an abandoned cart. Cancelling one after it was fired
		// (with a void log) comes with the kitchen tickets (card R8).
		if sale.SentAt != nil {
			return saleErr(connect.CodeFailedPrecondition, "sale.order_sent", &posifacev1.SaleServiceErr{
				Error: &posifacev1.SaleServiceErr_OrderSent{OrderSent: &posifacev1.OrderSentErr{SaleId: sale.ID, OrderName: sale.OrderName}},
			})
		}
		// A table's bill (Meja, card R7) is never dropped as a cart: the
		// table is freed by paying it or TableService.CloseTable.
		if sale.TableID != nil {
			return errOnTable(tx, &sale)
		}
		if err := tx.Where("sale_id = ?", sale.ID).Delete(&model.SaleItem{}).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if err := tx.Delete(&sale).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		return nil
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&posifacev1.DiscardSaleResponse{}), nil
}
