package table

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// CloseTable frees a table opened by mistake (guests left before ordering):
// its bills are dropped, only while none of them has a dish
// (table.not_empty: a bill with dishes is paid, or its dishes are taken off
// first).
func (s *TableService) CloseTable(
	ctx context.Context,
	req *connect.Request[posifacev1.CloseTableRequest],
) (*connect.Response[posifacev1.CloseTableResponse], error) {
	_, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		t, err := findTable(tx, wh, req.Msg.TableId)
		if err != nil {
			return err
		}
		bills, err := openBills(tx, t.ID)
		if err != nil {
			return err
		}
		if len(bills) == 0 {
			return nil
		}
		ids := make([]string, 0, len(bills))
		for _, b := range bills {
			ids = append(ids, b.ID)
		}
		var n int64
		if err := tx.Model(&model.SaleItem{}).Where("sale_id IN ?", ids).Count(&n).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if n > 0 {
			return tableErr(connect.CodeFailedPrecondition, "table.not_empty", &posifacev1.TableServiceErr{
				Error: &posifacev1.TableServiceErr_NotEmpty{NotEmpty: &posifacev1.TableNotEmptyErr{TableId: t.ID, TableName: t.Name, ItemCount: int32(n)}},
			})
		}
		if err := refuseIfPartPaid(tx, ids...); err != nil {
			return err
		}
		return tx.Where("id IN ?", ids).Delete(&model.Sale{}).Error
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&posifacev1.CloseTableResponse{}), nil
}
