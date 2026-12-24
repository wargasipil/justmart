package sale

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/history"
	"github.com/justmart/backend/internal/service/common"
)

func (s *SaleService) DetachPrescription(
	ctx context.Context,
	req *connect.Request[posifacev1.DetachPrescriptionRequest],
) (*connect.Response[posifacev1.DetachPrescriptionResponse], error) {
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		sale, err := s.draftForUpdate(tx, req.Msg.SaleId)
		if err != nil {
			return err
		}
		// Block detach while any Rx-required product is still in the cart — the
		// user must remove those lines first (they'd otherwise be uncovered).
		var rxNames []string
		if err := tx.Table("sale_items AS si").
			Joins("JOIN products p ON p.id = si.product_id").
			Where("si.sale_id = ? AND p.prescription_required = ?", sale.ID, true).
			Order("si.created_at, si.id").
			Pluck("p.name", &rxNames).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if len(rxNames) > 0 {
			return saleErr(connect.CodeFailedPrecondition, "sale.rx_items_in_cart", &posifacev1.SaleServiceErr{
				Error: &posifacev1.SaleServiceErr_RxItemsInCart{RxItemsInCart: &posifacev1.RxItemsInCartErr{
					Count: int32(len(rxNames)), ProductName: rxNames[0],
				}},
			})
		}
		// Clear the resep link + its service-fee snapshot, then recompute totals.
		if err := tx.Model(sale).Updates(map[string]any{"prescription_id": nil, "biaya_jasa": 0}).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if err := recomputeSaleTotals(tx, sale.ID); err != nil {
			return err
		}
		return recordSale(ctx, tx, sale.ID, history.SaleRxDetached, nil)
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}

	sale, err := s.loadFull(ctx, req.Msg.SaleId)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&posifacev1.DetachPrescriptionResponse{Sale: saleToProto(sale)}), nil
}
