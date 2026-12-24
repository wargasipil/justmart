package table

import (
	"context"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/history"
	"github.com/justmart/backend/internal/service/common"
)

// RequestBill marks that the guests asked for the bill ("Minta bill", the
// Pelayan's phone): the table's card shows it at the till. Asking again keeps
// the first time.
func (s *TableService) RequestBill(
	ctx context.Context,
	req *connect.Request[posifacev1.RequestBillRequest],
) (*connect.Response[posifacev1.RequestBillResponse], error) {
	_, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		bill, err := findBill(tx, wh, req.Msg.SaleId)
		if err != nil {
			return err
		}
		if bill.BillRequestedAt != nil {
			return nil
		}
		if err := tx.Model(bill).Update("bill_requested_at", time.Now()).Error; err != nil {
			return err
		}
		return history.Record(ctx, tx, history.DocSale, bill.ID, history.SaleBillRequested, nil)
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	bills, err := s.sales.BillsProto(ctx, []string{req.Msg.SaleId})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&posifacev1.RequestBillResponse{Bill: bills[0]}), nil
}
