package common

import (
	"gorm.io/gorm"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// Names a typed error carries (docs/errors.md): best effort reads for the
// sentence a shop user sees. Each returns "" when the row is gone or the read
// fails; the refusal itself never depends on them.

// ProductNameOf is a product's name.
func ProductNameOf(db *gorm.DB, id string) string {
	var p model.Product
	_ = db.Select("id", "name").Where("id = ?", id).Limit(1).Find(&p).Error
	return p.Name
}

// BaseUnitNameOf is the name of a product's base unit ("tablet").
func BaseUnitNameOf(db *gorm.DB, productID string) string {
	var u model.ProductUnit
	_ = db.Select("id", "name").Where("product_id = ? AND is_base", productID).Limit(1).Find(&u).Error
	if u.Name != "" {
		return u.Name
	}
	var p model.Product
	_ = db.Select("id", "unit").Where("id = ?", productID).Limit(1).Find(&p).Error
	return p.Unit
}

// WarehouseNameOf is a warehouse's name.
func WarehouseNameOf(db *gorm.DB, id string) string {
	var w model.Warehouse
	_ = db.Select("id", "name").Where("id = ?", id).Limit(1).Find(&w).Error
	return w.Name
}

// LotShort describes one lot holding less in a warehouse than a request takes
// out of it, in the product's base unit: the shared
// CommonErr.lot_insufficient_stock data.
func LotShort(db *gorm.DB, batchID, warehouseID string, available, requested int64) *errorifacev1.LotInsufficientStockErr {
	var b model.Batch
	_ = db.Select("id", "product_id", "batch_number").Where("id = ?", batchID).Limit(1).Find(&b).Error
	return &errorifacev1.LotInsufficientStockErr{
		ProductId:     b.ProductID,
		ProductName:   ProductNameOf(db, b.ProductID),
		BatchId:       batchID,
		BatchNumber:   b.BatchNumber,
		WarehouseId:   warehouseID,
		WarehouseName: WarehouseNameOf(db, warehouseID),
		UnitName:      BaseUnitNameOf(db, b.ProductID),
		Available:     available,
		Requested:     requested,
	}
}
