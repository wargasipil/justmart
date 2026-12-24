package table

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/history"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// SplitEqual sets a bill to be paid in N equal parts (Pisah bill > Bagi rata,
// 2..20): each guest pays a part on its own (SaleService.PayBillPart), by
// any method. 0 or 1 undoes it while no part is paid; once one is, the
// number cannot change (sale.bill_part_paid).
func (s *TableService) SplitEqual(
	ctx context.Context,
	req *connect.Request[posifacev1.SplitEqualRequest],
) (*connect.Response[posifacev1.SplitEqualResponse], error) {
	_, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	parts := req.Msg.Parts
	if parts == 1 {
		parts = 0
	}
	if parts < 0 || parts > common.MaxSplitParts {
		return nil, errRange("table.parts_invalid", "parts", 2, int64(common.MaxSplitParts))
	}
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		bill, err := findBill(tx, wh, req.Msg.SaleId)
		if err != nil {
			return err
		}
		if err := refuseIfPartPaid(tx, bill.ID); err != nil {
			return err
		}
		if parts > 0 {
			var n int64
			if err := tx.Model(&model.SaleItem{}).Where("sale_id = ?", bill.ID).Count(&n).Error; err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
			if n == 0 {
				return errCartEmpty()
			}
		}
		if err := tx.Model(bill).Update("split_parts", parts).Error; err != nil {
			return err
		}
		return history.Record(ctx, tx, history.DocSale, bill.ID, history.SaleSplit, history.D{"parts": parts})
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	bills, err := s.sales.BillsProto(ctx, []string{req.Msg.SaleId})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&posifacev1.SplitEqualResponse{Bill: bills[0]}), nil
}
