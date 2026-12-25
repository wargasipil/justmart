package warehouse

import (
	"connectrpc.com/connect"
	"gorm.io/gorm"

	warehouseifacev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// The warehouse service's typed errors (docs/errors.md, card E3).

func warehouseErr(code connect.Code, token string, e *warehouseifacev1.WarehouseServiceErr) *connect.Error {
	return errs.New(code, token, e)
}

func errWarehouseNotFound(id string) *connect.Error {
	return errs.NotFound("warehouse.not_found", "warehouse", id, "")
}

func errDefaultNotArchivable(w *model.Warehouse) *connect.Error {
	return warehouseErr(connect.CodeFailedPrecondition, "warehouse.default_not_archivable", &warehouseifacev1.WarehouseServiceErr{
		Error: &warehouseifacev1.WarehouseServiceErr_DefaultNotArchivable{DefaultNotArchivable: &warehouseifacev1.DefaultWarehouseArchiveErr{
			WarehouseId: w.ID, WarehouseName: w.Name,
		}},
	})
}

// errHasStock: the warehouse still holds qty (base units) over lots lots.
func errHasStock(w *model.Warehouse, qty, lots int64) *connect.Error {
	return warehouseErr(connect.CodeFailedPrecondition, "warehouse.has_stock", &warehouseifacev1.WarehouseServiceErr{
		Error: &warehouseifacev1.WarehouseServiceErr_HasStock{HasStock: &warehouseifacev1.WarehouseHasStockErr{
			WarehouseId: w.ID, WarehouseName: w.Name, Quantity: qty, LotCount: lots,
		}},
	})
}

func errNoAccess(db *gorm.DB, userID, warehouseID string) *connect.Error {
	var u model.User
	_ = db.Select("id", "name").Where("id = ?", userID).Limit(1).Find(&u).Error
	return warehouseErr(connect.CodePermissionDenied, "warehouse.no_access", &warehouseifacev1.WarehouseServiceErr{
		Error: &warehouseifacev1.WarehouseServiceErr_NoAccess{NoAccess: &warehouseifacev1.NoWarehouseAccessErr{
			WarehouseId: warehouseID, WarehouseName: common.WarehouseNameOf(db, warehouseID),
			UserId: userID, UserName: u.Name,
		}},
	})
}

// errCodeTaken names the warehouse that already has the code.
func errCodeTaken(db *gorm.DB, code string) *connect.Error {
	var w model.Warehouse
	_ = db.Select("id", "name").Where("code = ?", code).Limit(1).Find(&w).Error
	return errs.Taken("warehouse.code_taken", "warehouse", "code", code, w.ID, w.Name)
}
