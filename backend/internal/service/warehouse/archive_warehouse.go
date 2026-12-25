package warehouse

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	warehouseifacev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
)

func (s *WarehouseService) ArchiveWarehouse(
	ctx context.Context,
	req *connect.Request[warehouseifacev1.ArchiveWarehouseRequest],
) (*connect.Response[warehouseifacev1.ArchiveWarehouseResponse], error) {
	row, err := s.load(ctx, req.Msg.Id)
	if err != nil {
		return nil, err
	}
	if row.IsDefault {
		return nil, errDefaultNotArchivable(row)
	}
	// A warehouse that still holds stock cannot be archived: an archived
	// warehouse takes no transfer, so the goods would be stranded there.
	// Enforced here, not only by the Gudang page (v2.1.1).
	qty, lots, err := stockIn(ctx, s.db, row.ID)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if lots > 0 {
		return nil, errHasStock(row, qty, lots)
	}
	if err := s.db.WithContext(ctx).Model(row).Update("active", false).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	row.Active = false
	return connect.NewResponse(&warehouseifacev1.ArchiveWarehouseResponse{Warehouse: warehouseToProto(row)}), nil
}

// stockIn is what a warehouse still holds: the base quantity over the lots
// whose ledger sum there is above zero (a lot at 0 or below holds nothing).
func stockIn(ctx context.Context, db *gorm.DB, warehouseID string) (qty, lots int64, err error) {
	sub := db.Table("stock_movements").
		Select("batch_id, SUM(qty) AS qty").
		Where("warehouse_id = ?", warehouseID).
		Group("batch_id").
		Having("SUM(qty) > 0")
	var out struct {
		Lots int64
		Qty  int64
	}
	err = db.WithContext(ctx).Table("(?) AS t", sub).
		Select("COUNT(*) AS lots, COALESCE(SUM(t.qty), 0) AS qty").
		Scan(&out).Error
	return out.Qty, out.Lots, err
}
