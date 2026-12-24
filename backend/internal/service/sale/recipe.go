package sale

import (
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// consumption is one "take N base units of product P, on behalf of sale line
// L" instruction (the recipe engine, card R2). Every movement written for it
// carries the SALE LINE's id, so COGS (SALE movements joined by sale_item_id,
// at each lot's cost) is the ingredients' cost for a recipe item with no
// change to any report.
type consumption struct {
	SaleItemID string
	ProductID  string
	Need       int64
	// A plain line's selling unit, so a refusal can say "3 strip": the
	// line's unit name and how many base units it holds (0 = base).
	UnitName   string
	UnitFactor int64
	// FromRecipe: an ingredient a recipe item draws. Never refused for want
	// of stock: the shortfall goes to a deficit lot (decision 2).
	FromRecipe bool
}

// resolveConsumption expands a cart into what it takes out of stock: an item
// with recipe lines draws each component (base_qty x qty_base); any other line
// draws itself (the behaviour before recipes). One level deep: a component
// never has a recipe of its own (RecipeService refuses it).
func resolveConsumption(tx *gorm.DB, items []model.SaleItem) ([]consumption, error) {
	ids := make([]string, 0, len(items))
	seen := map[string]struct{}{}
	for i := range items {
		if _, ok := seen[items[i].ProductID]; !ok {
			seen[items[i].ProductID] = struct{}{}
			ids = append(ids, items[i].ProductID)
		}
	}
	recipes, err := common.RecipesFor(tx, ids)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	// Menu options (card R6): each picked option's own ingredients are drawn
	// beside the dish's recipe, the same way (FEFO, never refused).
	optionLines, err := pickedIngredients(tx, items)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := make([]consumption, 0, len(items))
	for i := range items {
		it := items[i]
		need := int64(it.BaseQty)
		if need <= 0 {
			need = int64(it.Qty) // back-compat for rows created before UOM
		}
		for _, l := range optionLines[it.ID] {
			out = append(out, consumption{SaleItemID: it.ID, ProductID: l.ComponentProductID, Need: need * l.QtyBase, FromRecipe: true})
		}
		lines := recipes[it.ProductID]
		if len(lines) == 0 {
			out = append(out, consumption{SaleItemID: it.ID, ProductID: it.ProductID, Need: need, UnitName: it.UnitName, UnitFactor: int64(it.UnitFactor)})
			continue
		}
		for _, l := range lines {
			out = append(out, consumption{SaleItemID: it.ID, ProductID: l.ComponentProductID, Need: need * l.QtyBase, FromRecipe: true})
		}
	}
	return out, nil
}

// consumedProductIDs: the products whose lots a cart draws (for a recipe item
// the INGREDIENTS), deduped, to lock before availability is read.
func consumedProductIDs(cons []consumption) []string {
	seen := map[string]struct{}{}
	ids := make([]string, 0, len(cons))
	for _, c := range cons {
		if _, ok := seen[c.ProductID]; !ok {
			seen[c.ProductID] = struct{}{}
			ids = append(ids, c.ProductID)
		}
	}
	return ids
}

// consume writes the SALE movements for one instruction: FEFO over the lots
// of the sale's warehouse, never an expired lot. A short plain line refuses
// the sale (sale.stock_expired / sale.insufficient_stock); a short recipe
// ingredient draws the rest from its deficit lot and the sale goes through.
func consume(tx *gorm.DB, c consumption, warehouseID, userID string, now time.Time) error {
	needed := c.Need
	var batches []model.Batch
	if err := tx.Where("product_id = ?", c.ProductID).
		Order("expiry_date ASC, received_at ASC, id ASC").
		Find(&batches).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	saleItemID := c.SaleItemID
	write := func(batchID string, take int64) error {
		mv := model.StockMovement{
			BatchID:     batchID,
			Qty:         -int32(take),
			Type:        movementTypeSale,
			Reason:      "POS sale",
			UserID:      userID,
			SaleItemID:  &saleItemID,
			WarehouseID: warehouseID,
		}
		if err := tx.Create(&mv).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		return nil
	}
	// Goods set aside on a Disiapkan supplier return are not sellable (RT1).
	lotIDs := make([]string, 0, len(batches))
	for _, b := range batches {
		lotIDs = append(lotIDs, b.ID)
	}
	held, err := common.HeldByBatch(tx, warehouseID, lotIDs)
	if err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	// Stock FEFO skipped because its lot had expired (expired lots sort first).
	var expired int64
	var expiredOn time.Time
	for _, b := range batches {
		if needed <= 0 {
			break
		}
		var avail int64
		if err := tx.Model(&model.StockMovement{}).
			Where("batch_id = ? AND warehouse_id = ?", b.ID, warehouseID).
			Select("COALESCE(SUM(qty), 0)").
			Scan(&avail).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		avail -= held[b.ID]
		if avail <= 0 {
			continue
		}
		if common.ExpiryPassed(b.ExpiryDate, now) {
			expired += avail
			if b.ExpiryDate.After(expiredOn) {
				expiredOn = b.ExpiryDate
			}
			continue
		}
		take := needed
		if take > avail {
			take = avail
		}
		if err := write(b.ID, take); err != nil {
			return err
		}
		needed -= take
	}
	if needed <= 0 {
		return nil
	}
	if c.FromRecipe {
		lot, err := common.DeficitLot(tx, c.ProductID, now)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		return write(lot.ID, needed)
	}
	// Short: refuse the whole sale (the tx rolls back every movement written
	// so far). There is no override for expired stock: the fix is a
	// write-off, or SetBatchExpiry when the date was typed wrong.
	return shortStockErr(tx, c, c.Need-needed, expired, expiredOn)
}
