package common

import (
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"

	"github.com/justmart/backend/internal/model"
)

// The recipe engine's shared pieces (card R2, migration 00076): latest
// purchase cost, stock per product in a warehouse, the display pack unit,
// deficit lots and their settlement, and the sell window. Core: every pack
// gets them, only the restaurant pack has screens for them yet.

// Cost is a price per base unit as a fraction, Num / Den rupiah: a kg bought
// at 14.000 for 1000 g is {14000, 1000}. The zero Cost (Den 0) = unknown.
type Cost struct {
	Num int64
	Den int64
}

// Known reports whether a purchase price was found.
func (c Cost) Known() bool { return c.Den > 0 }

// Of is qty base units at this cost, rounded half up (0 when unknown).
func (c Cost) Of(qty int64) int64 {
	if c.Den <= 0 {
		return 0
	}
	return roundDiv(qty*c.Num, c.Den)
}

// PerUnit is the cost of one base unit, rounded half up.
func (c Cost) PerUnit() int64 { return c.Of(1) }

func roundDiv(a, b int64) int64 {
	if b == 0 {
		return 0
	}
	if a < 0 {
		return -roundDiv(-a, b)
	}
	return (a + b/2) / b
}

// LatestCosts returns each product's LATEST purchase price ("harga beli
// terakhir"): the newest lot (received_at, then created_at) that carries a
// cost and is not a deficit lot. The lot's exact pack cost is used when it has
// one (cost_pack_price / cost_pack_factor), so a kg at 14.000 is 14 per gram
// exactly instead of a rounded per-unit figure. Products never bought with a
// cost are absent. Lots are company-wide, so the price is too.
func LatestCosts(db *gorm.DB, productIDs []string) (map[string]Cost, error) {
	out := map[string]Cost{}
	if len(productIDs) == 0 {
		return out, nil
	}
	var lots []model.Batch
	if err := db.Select("product_id", "cost_price", "cost_pack_price", "cost_pack_factor", "received_at", "created_at").
		Where("product_id IN ? AND cost_price > 0 AND is_deficit = ?", productIDs, false).
		Order("product_id, received_at DESC, created_at DESC, id DESC").
		Find(&lots).Error; err != nil {
		return nil, err
	}
	for _, b := range lots {
		if _, ok := out[b.ProductID]; ok {
			continue
		}
		if b.CostPackFactor > 0 && b.CostPackPrice > 0 {
			out[b.ProductID] = Cost{Num: b.CostPackPrice, Den: b.CostPackFactor}
		} else {
			out[b.ProductID] = Cost{Num: b.CostPrice, Den: 1}
		}
	}
	return out, nil
}

// StockByProduct returns on-hand base units per product in one warehouse
// (negative when a deficit lot is out). Absent = no movement there.
func StockByProduct(db *gorm.DB, warehouseID string, productIDs []string) (map[string]int64, error) {
	out := map[string]int64{}
	if len(productIDs) == 0 {
		return out, nil
	}
	type row struct {
		ProductID string `gorm:"column:product_id"`
		Qty       int64  `gorm:"column:qty"`
	}
	var rows []row
	if err := db.Table("stock_movements AS sm").
		Select("b.product_id AS product_id, COALESCE(SUM(sm.qty), 0) AS qty").
		Joins("JOIN batches b ON b.id = sm.batch_id").
		Where("sm.warehouse_id = ? AND b.product_id IN ?", warehouseID, productIDs).
		Group("b.product_id").Scan(&rows).Error; err != nil {
		return nil, err
	}
	for _, r := range rows {
		out[r.ProductID] = r.Qty
	}
	return out, nil
}

// PackUnit is the unit a stock figure is shown in: a product's largest active
// unit (kg for an ingredient kept in g). Factor 1 + its base name otherwise.
type PackUnit struct {
	Name   string
	Factor int64
}

// PackUnits returns each product's largest active non-base unit (absent when
// it has only its base unit).
func PackUnits(db *gorm.DB, productIDs []string) (map[string]PackUnit, error) {
	out := map[string]PackUnit{}
	if len(productIDs) == 0 {
		return out, nil
	}
	var units []model.ProductUnit
	if err := db.Where("product_id IN ? AND active = ? AND is_base = ? AND factor > 1", productIDs, true, false).
		Order("product_id, factor DESC, sort_order, id").Find(&units).Error; err != nil {
		return nil, err
	}
	for _, u := range units {
		if _, ok := out[u.ProductID]; !ok {
			out[u.ProductID] = PackUnit{Name: u.Name, Factor: u.Factor}
		}
	}
	return out, nil
}

// RecipesFor loads the recipe lines of the given products, by product, in
// their order.
func RecipesFor(db *gorm.DB, productIDs []string) (map[string][]model.ProductRecipeItem, error) {
	out := map[string][]model.ProductRecipeItem{}
	if len(productIDs) == 0 {
		return out, nil
	}
	var lines []model.ProductRecipeItem
	if err := db.Where("product_id IN ?", productIDs).Order("product_id, sort_order, created_at, id").
		Find(&lines).Error; err != nil {
		return nil, err
	}
	for _, l := range lines {
		out[l.ProductID] = append(out[l.ProductID], l)
	}
	return out, nil
}

// DeficitBatchNumber is the batch number a deficit lot carries.
const DeficitBatchNumber = "MINUS"

// DeficitLot returns the deficit lot to draw a shortfall of productID from:
// one carrying today's latest purchase price as its cost (reused while that
// price holds, a new one when it changes, so a past sale's cost never moves).
// Created on demand with no expiry. The caller holds the product's lot locks.
func DeficitLot(tx *gorm.DB, productID string, now time.Time) (*model.Batch, error) {
	costs, err := LatestCosts(tx, []string{productID})
	if err != nil {
		return nil, err
	}
	unit := costs[productID].PerUnit()
	var lot model.Batch
	err = tx.Where("product_id = ? AND is_deficit = ? AND cost_price = ?", productID, true, unit).
		Order("created_at, id").First(&lot).Error
	if err == nil {
		return &lot, nil
	}
	if err != gorm.ErrRecordNotFound {
		return nil, err
	}
	lot = model.Batch{
		ProductID:    productID,
		BatchNumber:  DeficitBatchNumber,
		ExpiryDate:   NoExpiryDate,
		ExpirySource: ExpirySourceNone,
		CostPrice:    unit,
		ReceivedAt:   time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC),
		IsDeficit:    true,
	}
	if err := tx.Create(&lot).Error; err != nil {
		return nil, err
	}
	return &lot, nil
}

// DeficitSettleReason is the movement reason of a settlement.
const DeficitSettleReason = "Minus ditutup dari stok masuk"

// SettleDeficits closes deficit lots of productID that are minus in
// warehouseID out of stock that just arrived on lot fromBatchID (up to
// maxQty base units): a pair of ADJUSTMENT movements per lot, -n on the new
// lot and +n on the deficit lot. The product's total stock does not change;
// the books just stop carrying a minus lot next to a full one, so FEFO and
// the batch pages read true again. The value difference between the deficit
// lot's estimated cost and the real one lands in Laba rugi as an inventory
// gain/loss, like any adjustment. Returns the base units settled.
func SettleDeficits(tx *gorm.DB, productID, warehouseID, fromBatchID string, maxQty int64, userID string) (int64, error) {
	if maxQty <= 0 {
		return 0, nil
	}
	type row struct {
		BatchID string `gorm:"column:batch_id"`
		Qty     int64  `gorm:"column:qty"`
	}
	var rows []row
	if err := tx.Table("stock_movements AS sm").
		Select("sm.batch_id AS batch_id, COALESCE(SUM(sm.qty), 0) AS qty").
		Joins("JOIN batches b ON b.id = sm.batch_id").
		Where("b.product_id = ? AND b.is_deficit = ? AND sm.warehouse_id = ?", productID, true, warehouseID).
		Group("sm.batch_id").Having("SUM(sm.qty) < 0").
		Order("sm.batch_id").Scan(&rows).Error; err != nil {
		return 0, err
	}
	var settled int64
	for _, r := range rows {
		n := -r.Qty
		if n > maxQty-settled {
			n = maxQty - settled
		}
		if n <= 0 {
			break
		}
		for _, mv := range []model.StockMovement{
			{BatchID: fromBatchID, Qty: -int32(n), Type: "ADJUSTMENT", Reason: DeficitSettleReason, UserID: userID, WarehouseID: warehouseID},
			{BatchID: r.BatchID, Qty: int32(n), Type: "ADJUSTMENT", Reason: DeficitSettleReason, UserID: userID, WarehouseID: warehouseID},
		} {
			mv := mv
			if err := tx.Create(&mv).Error; err != nil {
				return settled, err
			}
		}
		settled += n
	}
	return settled, nil
}

// SellWindow validation and reading. Days: bit 0 = Monday .. bit 6 = Sunday.
const AllSellDays = 0x7f

// ParseClock reads "HH:MM" (00:00..23:59) into minutes since midnight; ""
// is ok=true with -1 (no bound).
func ParseClock(s string) (int, bool) {
	s = strings.TrimSpace(s)
	if s == "" {
		return -1, true
	}
	var h, m int
	if len(s) != 5 || s[2] != ':' {
		return 0, false
	}
	if _, err := fmt.Sscanf(s, "%02d:%02d", &h, &m); err != nil || h < 0 || h > 23 || m < 0 || m > 59 {
		return 0, false
	}
	return h*60 + m, true
}

// InSellWindow reports whether now (shop-local) falls in the product's days
// and hours. A window whose end is before its start runs past midnight
// (18:00-02:00). An unreadable stored clock is treated as no bound.
func InSellWindow(p *model.Product, now time.Time) bool {
	now = now.In(time.Local)
	if p.SellDays&AllSellDays != 0 {
		bit := int32(1) << uint((int(now.Weekday())+6)%7)
		if p.SellDays&bit == 0 {
			return false
		}
	}
	from, ok1 := ParseClock(p.SellFrom)
	until, ok2 := ParseClock(p.SellUntil)
	if !ok1 {
		from = -1
	}
	if !ok2 {
		until = -1
	}
	cur := now.Hour()*60 + now.Minute()
	switch {
	case from < 0 && until < 0:
		return true
	case from < 0:
		return cur < until
	case until < 0:
		return cur >= from
	case from <= until:
		return cur >= from && cur < until
	default: // past midnight
		return cur >= from || cur < until
	}
}

// SellableNow: not marked sold out and inside its sell window.
func SellableNow(p *model.Product, now time.Time) bool {
	return !p.SoldOut && InSellWindow(p, now)
}

// FoodCostTarget returns the food cost target for a category: its own, else
// its group's (basis points; 0 = none) and the category it came from.
func FoodCostTarget(db *gorm.DB, categoryID string) (int32, string, error) {
	if categoryID == "" {
		return 0, "", nil
	}
	var c model.Category
	if err := db.Where("id = ?", categoryID).First(&c).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return 0, "", nil
		}
		return 0, "", err
	}
	if c.FoodCostTargetBP > 0 {
		return c.FoodCostTargetBP, c.ID, nil
	}
	if c.ParentID != nil && *c.ParentID != "" {
		var g model.Category
		if err := db.Where("id = ?", *c.ParentID).First(&g).Error; err == nil && g.FoodCostTargetBP > 0 {
			return g.FoodCostTargetBP, g.ID, nil
		}
	}
	return 0, "", nil
}
