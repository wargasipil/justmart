package common

import (
	"sort"
	"strings"

	"gorm.io/gorm"
)

// Goods set aside on a supplier return ("Retur ke pemasok", card RT1).
//
// A return in Disiapkan (PREPARED) holds its lines' qty on their lots without
// any stock movement: the goods are still the shop's stock and stock value,
// but they are not sellable, transferable, writable off or countable as a
// shortage. Every path that takes stock out of a lot therefore reads the lot's
// FREE qty = ledger qty - held qty (FreeQtyInWarehouse / HeldByBatch), under
// the same batch row lock it already takes. Dikirim writes the real
// PURCHASE_RETURN movement and the hold ends; Batal just ends it.

// ReturnStatusPrepared is the status whose lines hold stock.
const ReturnStatusPrepared = "PREPARED"

// HeldSQL is a derived table (batch_id, warehouse_id, held) of every held
// qty; join it LEFT and subtract COALESCE(h.held, 0).
const HeldSQL = "(SELECT i.batch_id AS batch_id, r.warehouse_id AS warehouse_id, SUM(i.qty) AS held " +
	"FROM purchase_return_items i JOIN purchase_returns r ON r.id = i.purchase_return_id " +
	"WHERE r.status = 'PREPARED' GROUP BY i.batch_id, r.warehouse_id)"

// HeldQty is the qty of a lot held in one warehouse.
func HeldQty(db *gorm.DB, batchID, warehouseID string) (int64, error) {
	var held int64
	err := db.Table("purchase_return_items i").
		Joins("JOIN purchase_returns r ON r.id = i.purchase_return_id").
		Where("r.status = ? AND i.batch_id = ? AND r.warehouse_id = ?", ReturnStatusPrepared, batchID, warehouseID).
		Select("COALESCE(SUM(i.qty), 0)").Scan(&held).Error
	return held, err
}

// HeldByBatch maps lot id -> held qty in warehouseID ("" = every warehouse)
// for the given lots (nil = every lot).
func HeldByBatch(db *gorm.DB, warehouseID string, batchIDs []string) (map[string]int64, error) {
	out := map[string]int64{}
	if batchIDs != nil && len(batchIDs) == 0 {
		return out, nil
	}
	q := db.Table("purchase_return_items i").
		Joins("JOIN purchase_returns r ON r.id = i.purchase_return_id").
		Where("r.status = ?", ReturnStatusPrepared)
	if warehouseID != "" {
		q = q.Where("r.warehouse_id = ?", warehouseID)
	}
	if batchIDs != nil {
		q = q.Where("i.batch_id IN ?", batchIDs)
	}
	var rows []struct {
		BatchID string
		Held    int64
	}
	if err := q.Select("i.batch_id AS batch_id, COALESCE(SUM(i.qty), 0) AS held").
		Group("i.batch_id").Scan(&rows).Error; err != nil {
		return nil, err
	}
	for _, r := range rows {
		out[r.BatchID] = r.Held
	}
	return out, nil
}

// HeldReturnNos maps lot id -> the RTN numbers holding it in warehouseID
// ("" = every warehouse), sorted.
func HeldReturnNos(db *gorm.DB, warehouseID string, batchIDs []string) (map[string][]string, error) {
	out := map[string][]string{}
	if len(batchIDs) == 0 {
		return out, nil
	}
	q := db.Table("purchase_return_items i").
		Joins("JOIN purchase_returns r ON r.id = i.purchase_return_id").
		Where("r.status = ? AND i.batch_id IN ?", ReturnStatusPrepared, batchIDs)
	if warehouseID != "" {
		q = q.Where("r.warehouse_id = ?", warehouseID)
	}
	var rows []struct {
		BatchID  string
		ReturnNo *string
	}
	if err := q.Select("DISTINCT i.batch_id AS batch_id, r.return_no AS return_no").Scan(&rows).Error; err != nil {
		return nil, err
	}
	for _, r := range rows {
		if no := strings.TrimSpace(Deref(r.ReturnNo)); no != "" {
			out[r.BatchID] = append(out[r.BatchID], no)
		}
	}
	for k := range out {
		sort.Strings(out[k])
	}
	return out, nil
}

// FreeQtyInWarehouse is what a lot has free in a warehouse: its ledger qty
// minus what a Disiapkan supplier return holds. Use it (under the lot's row
// lock) wherever stock is taken out.
func FreeQtyInWarehouse(db *gorm.DB, batchID, warehouseID string) (int64, error) {
	var total int64
	if err := db.Table("stock_movements").
		Where("batch_id = ? AND warehouse_id = ?", batchID, warehouseID).
		Select("COALESCE(SUM(qty), 0)").Scan(&total).Error; err != nil {
		return 0, err
	}
	held, err := HeldQty(db, batchID, warehouseID)
	if err != nil {
		return 0, err
	}
	return total - held, nil
}
