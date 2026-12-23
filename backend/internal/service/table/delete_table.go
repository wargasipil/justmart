package table

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// DeleteTable archives a free table (past sales keep pointing at it, its name
// is free again). A taken table is refused (table.has_open_bill).
func (s *TableService) DeleteTable(
	ctx context.Context,
	req *connect.Request[posifacev1.DeleteTableRequest],
) (*connect.Response[posifacev1.DeleteTableResponse], error) {
	_, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		t, err := findTable(tx, wh, req.Msg.Id)
		if err != nil {
			return err
		}
		bills, err := openBills(tx, t.ID)
		if err != nil {
			return err
		}
		if len(bills) > 0 {
			return tableErr(connect.CodeFailedPrecondition, "table.has_open_bill", &posifacev1.TableServiceErr{
				Error: &posifacev1.TableServiceErr_HasOpenBill{HasOpenBill: &posifacev1.TableHasOpenBillErr{TableId: t.ID, TableName: t.Name, BillCount: int32(len(bills))}},
			})
		}
		return tx.Model(t).Update("active", false).Error
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&posifacev1.DeleteTableResponse{}), nil
}
