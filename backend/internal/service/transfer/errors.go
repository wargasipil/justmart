package transfer

import (
	"errors"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	warehouseifacev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// The transfer and transfer-request services' typed errors (docs/errors.md,
// card E3): the token stays the Connect message, the detail carries the data.

func errWarehouseRequired(from string) *connect.Error {
	field := "to_warehouse_id"
	if from == "" {
		field = "from_warehouse_id"
	}
	return errs.Required("transfer.warehouse_required", field)
}

func sameWarehouse(db *gorm.DB, id string) *warehouseifacev1.SameWarehouseErr {
	return &warehouseifacev1.SameWarehouseErr{WarehouseId: id, WarehouseName: common.WarehouseNameOf(db, id)}
}

func errSameWarehouse(db *gorm.DB, id string) *connect.Error {
	return errs.New(connect.CodeInvalidArgument, "transfer.same_warehouse", &warehouseifacev1.StockTransferServiceErr{
		Error: &warehouseifacev1.StockTransferServiceErr_SameWarehouse{SameWarehouse: sameWarehouse(db, id)},
	})
}

func errRequestSameWarehouse(db *gorm.DB, id string) *connect.Error {
	return errs.New(connect.CodeInvalidArgument, "transfer.same_warehouse", &warehouseifacev1.TransferRequestServiceErr{
		Error: &warehouseifacev1.TransferRequestServiceErr_SameWarehouse{SameWarehouse: sameWarehouse(db, id)},
	})
}

// errLotExpired: the lot is past its expiry, so it is not moved.
func errLotExpired(db *gorm.DB, b *model.Batch) *connect.Error {
	return errs.New(connect.CodeFailedPrecondition, "transfer.lot_expired", &warehouseifacev1.StockTransferServiceErr{
		Error: &warehouseifacev1.StockTransferServiceErr_LotExpired{LotExpired: &warehouseifacev1.ExpiredLotTransferErr{
			BatchId: b.ID, BatchNumber: b.BatchNumber, ProductName: common.ProductNameOf(db, b.ProductID),
			ExpiryUnix: b.ExpiryDate.Unix(),
		}},
	})
}

func errLinesRequired() *connect.Error {
	return errs.Required("transfer.lines_required", "lines")
}

func errQtyInvalid() *connect.Error {
	return errs.Min("transfer.qty_invalid", "qty", 1)
}

// errWarehouseUnusable: one of the two warehouses is archived (named) or gone.
// The first of ids that is not an active warehouse is the one named.
func errWarehouseUnusable(db *gorm.DB, token string, ids ...string) *connect.Error {
	for _, id := range ids {
		var w model.Warehouse
		err := db.Where("id = ?", id).First(&w).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return errs.Common(connect.CodeFailedPrecondition, token, &errorifacev1.CommonErr{
				Error: &errorifacev1.CommonErr_NotFound{NotFound: &errorifacev1.NotFoundErr{Entity: "warehouse", Id: id}},
			})
		}
		if err == nil && !w.Active {
			return errs.Common(connect.CodeFailedPrecondition, token, &errorifacev1.CommonErr{
				Error: &errorifacev1.CommonErr_Archived{Archived: &errorifacev1.ArchivedErr{Entity: "warehouse", Id: w.ID, Name: w.Name}},
			})
		}
	}
	return errs.Common(connect.CodeFailedPrecondition, token, &errorifacev1.CommonErr{
		Error: &errorifacev1.CommonErr_NotFound{NotFound: &errorifacev1.NotFoundErr{Entity: "warehouse"}},
	})
}

func errTransferNotFound(id string) *connect.Error {
	return errs.NotFound("transfer.not_found", "transfer", id, "")
}

// Transfer requests.

func requestErr(code connect.Code, token string, e *warehouseifacev1.TransferRequestServiceErr) *connect.Error {
	return errs.New(code, token, e)
}

// errRequestNotFound: also what a request outside the caller's warehouses
// answers, so it is not even confirmed to exist (no name sent).
func errRequestNotFound(id string) *connect.Error {
	return errs.NotFound("transfer_request.not_found", "transfer_request", id, "")
}

func errRequestNotAllowed(action string) *connect.Error {
	return errs.NotAllowed("transfer_request.not_allowed", action)
}

// errRequestNotPending reads the request again (inside the deciding tx) to
// say what it already is.
func errRequestNotPending(db *gorm.DB, id string) *connect.Error {
	var r model.TransferRequest
	_ = db.Where("id = ?", id).Limit(1).Find(&r).Error
	return requestErr(connect.CodeFailedPrecondition, "transfer_request.not_pending", &warehouseifacev1.TransferRequestServiceErr{
		Error: &warehouseifacev1.TransferRequestServiceErr_NotPending{NotPending: &warehouseifacev1.RequestNotPendingErr{
			RequestId: id, RequestNo: r.RequestNo, Status: r.Status,
		}},
	})
}

func errDuplicateProduct(db *gorm.DB, productID string) *connect.Error {
	return requestErr(connect.CodeInvalidArgument, "transfer_request.duplicate_product", &warehouseifacev1.TransferRequestServiceErr{
		Error: &warehouseifacev1.TransferRequestServiceErr_DuplicateProduct{DuplicateProduct: &warehouseifacev1.DuplicateProductErr{
			ProductId: productID, ProductName: common.ProductNameOf(db, productID),
		}},
	})
}

// errRequestProductUnusable: the first of pids that is not an active product,
// archived (named) or gone.
func errRequestProductUnusable(db *gorm.DB, pids []string) *connect.Error {
	const token = "transfer_request.product_not_found"
	for _, id := range pids {
		var p model.Product
		err := db.Where("id = ?", id).First(&p).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return errs.Common(connect.CodeFailedPrecondition, token, &errorifacev1.CommonErr{
				Error: &errorifacev1.CommonErr_NotFound{NotFound: &errorifacev1.NotFoundErr{Entity: "product", Id: id}},
			})
		}
		if err == nil && !p.Active {
			return errs.Common(connect.CodeFailedPrecondition, token, &errorifacev1.CommonErr{
				Error: &errorifacev1.CommonErr_Archived{Archived: &errorifacev1.ArchivedErr{Entity: "product", Id: p.ID, Name: p.Name}},
			})
		}
	}
	return errs.Common(connect.CodeFailedPrecondition, token, &errorifacev1.CommonErr{
		Error: &errorifacev1.CommonErr_NotFound{NotFound: &errorifacev1.NotFoundErr{Entity: "product"}},
	})
}

// errRequestShort: the source cannot cover a line (all its usable lots
// together), in the product's base unit.
func errRequestShort(db *gorm.DB, line model.TransferRequestLine, lots []lot) *connect.Error {
	var have int64
	for _, l := range lots {
		if l.ProductID == line.ProductID {
			have += l.Qty
		}
	}
	return errs.InsufficientStock("transfer_request.insufficient_stock", &errorifacev1.InsufficientStockErr{
		ProductId:   line.ProductID,
		ProductName: common.ProductNameOf(db, line.ProductID),
		UnitName:    common.BaseUnitNameOf(db, line.ProductID),
		Available:   have,
		Requested:   int64(line.Qty),
	})
}
