package recipe

import (
	"context"
	"errors"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// Stable tokens (frontends map them in their server-error catalogs).
const (
	TokenProductNotFound    = "recipe.product_not_found"
	TokenNotItem            = "recipe.product_not_item"
	TokenComponentNotFound  = "recipe.component_not_found"
	TokenComponentArchived  = "recipe.component_archived"
	TokenSelf               = "recipe.self"
	TokenComponentHasRecipe = "recipe.component_has_recipe"
	TokenUsedAsComponent    = "recipe.used_as_component"
	TokenQtyInvalid         = "recipe.qty_invalid"
	TokenComponentTaken     = "recipe.component_taken"
	TokenLineNotFound       = "recipe.line_not_found"
	TokenTargetNotEmpty     = "recipe.target_not_empty"
	TokenSourceEmpty        = "recipe.source_empty"
	TokenSellDaysInvalid    = "recipe.sell_days_invalid"
	TokenSellTimeInvalid    = "recipe.sell_time_invalid"
	TokenMinStockInvalid    = "recipe.min_stock_invalid"
	TokenNotIngredient      = "recipe.product_not_ingredient"
)

// MaxQtyBase bounds one line (base units per portion): a typo guard.
const MaxQtyBase = 1_000_000

func loadProduct(db *gorm.DB, id string) (*model.Product, error) {
	var p model.Product
	if err := db.Where("id = ?", strings.TrimSpace(id)).First(&p).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, common.TokenError(connect.CodeNotFound, TokenProductNotFound)
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &p, nil
}

// loadItem loads a product that may carry a recipe (an ITEM).
func loadItem(db *gorm.DB, id string) (*model.Product, error) {
	p, err := loadProduct(db, id)
	if err != nil {
		return nil, err
	}
	if common.NormalizeProductKind(p.ProductKind) != common.ProductKindItem {
		return nil, common.TokenError(connect.CodeFailedPrecondition, TokenNotItem)
	}
	return p, nil
}

// usedAsComponent: does any recipe list this product?
func usedAsComponent(db *gorm.DB, id string) (bool, error) {
	return common.ExistsBy(db, &model.ProductRecipeItem{}, "component_product_id = ?", id)
}

func hasRecipe(db *gorm.DB, id string) (bool, error) {
	return common.ExistsBy(db, &model.ProductRecipeItem{}, "product_id = ?", id)
}

// basePrice is a product's base-unit selling price.
func basePrice(db *gorm.DB, p *model.Product) (int64, error) {
	var u model.ProductUnit
	err := db.Where("product_id = ? AND is_base = ?", p.ID, true).First(&u).Error
	if err == nil {
		return u.SellPrice, nil
	}
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return p.UnitPrice, nil
	}
	return 0, err
}

// bp is part / whole in basis points, rounded half up (0 when whole <= 0).
func bp(part, whole int64) int32 {
	if whole <= 0 || part <= 0 {
		return 0
	}
	return int32((part*10000 + whole/2) / whole)
}

// costing builds an item's recipe with today's costing, the stock figures in
// the caller's active warehouse.
func costing(ctx context.Context, db *gorm.DB, caller auth.Principal, p *model.Product) (*inventoryifacev1.RecipeCosting, error) {
	db = db.WithContext(ctx)
	recipes, err := common.RecipesFor(db, []string{p.ID})
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	lines := recipes[p.ID]
	ids := make([]string, 0, len(lines))
	for _, l := range lines {
		ids = append(ids, l.ComponentProductID)
	}
	var comps []model.Product
	if len(ids) > 0 {
		if err := db.Where("id IN ?", ids).Find(&comps).Error; err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
	}
	byID := make(map[string]*model.Product, len(comps))
	for i := range comps {
		byID[comps[i].ID] = &comps[i]
	}
	wh, err := common.ResolveWarehouse(ctx, db, caller)
	if err != nil {
		return nil, err
	}
	costs, err := common.LatestCosts(db, ids)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	stock, err := common.StockByProduct(db, wh, ids)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	packs, err := common.PackUnits(db, ids)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	price, err := basePrice(db, p)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := &inventoryifacev1.RecipeCosting{ProductId: p.ID, Price: price}
	for _, l := range lines {
		c := byID[l.ComponentProductID]
		if c == nil {
			continue
		}
		cost := costs[c.ID]
		line := &inventoryifacev1.RecipeLine{
			Id:                  l.ID,
			ProductId:           p.ID,
			ComponentId:         c.ID,
			ComponentSku:        c.SKU,
			ComponentName:       c.Name,
			ComponentKind:       kindToProto(c.ProductKind),
			ComponentCategoryId: common.Deref(c.CategoryID),
			Unit:                c.Unit,
			QtyBase:             l.QtyBase,
			CostNum:             cost.Num,
			CostDen:             cost.Den,
			LineCost:            cost.Of(l.QtyBase),
			Stock:               stock[c.ID],
			MinStock:            c.MinStock,
			SortOrder:           l.SortOrder,
		}
		if !cost.Known() {
			line.CostNum, line.CostDen = 0, 1
			out.CostMissing = true
		}
		if pk, ok := packs[c.ID]; ok {
			line.PackUnit, line.PackFactor = pk.Name, pk.Factor
		}
		out.Hpp += line.LineCost
		out.Lines = append(out.Lines, line)
	}
	out.FoodCostBp = bp(out.Hpp, price)
	target, from, err := common.FoodCostTarget(db, common.Deref(p.CategoryID))
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out.TargetBp, out.TargetCategoryId = target, from
	return out, nil
}

func kindToProto(s string) inventoryifacev1.ProductKind {
	if common.NormalizeProductKind(s) == common.ProductKindIngredient {
		return inventoryifacev1.ProductKind_PRODUCT_KIND_INGREDIENT
	}
	return inventoryifacev1.ProductKind_PRODUCT_KIND_ITEM
}

func availabilityOf(p *model.Product, now time.Time) *inventoryifacev1.MenuAvailability {
	return &inventoryifacev1.MenuAvailability{
		SoldOut:      p.SoldOut,
		SellDays:     p.SellDays,
		SellFrom:     p.SellFrom,
		SellUntil:    p.SellUntil,
		AvailableNow: common.SellableNow(p, now),
	}
}

// ---- ingredients ----

type ingredientRow struct {
	ID             string     `gorm:"column:id"`
	SKU            string     `gorm:"column:sku"`
	Name           string     `gorm:"column:name"`
	CategoryID     *string    `gorm:"column:category_id"`
	Unit           string     `gorm:"column:unit"`
	MinStock       int64      `gorm:"column:min_stock"`
	Active         bool       `gorm:"column:active"`
	ImageUpdatedAt *time.Time `gorm:"column:image_updated_at"`
	Stock          int64      `gorm:"column:stock"`
	UsedIn         int32      `gorm:"column:used_in"`
}

// ingredientBase is every INGREDIENT with its stock in warehouse wh and how
// many ACTIVE items use it, as a derived table "t" to filter and sort on.
func ingredientBase(db *gorm.DB, wh string) *gorm.DB {
	stockSub := db.Session(&gorm.Session{NewDB: true}).Table("stock_movements AS sm").
		Select("b.product_id AS product_id, SUM(sm.qty) AS qty").
		Joins("JOIN batches b ON b.id = sm.batch_id").
		Where("sm.warehouse_id = ?", wh).
		Group("b.product_id")
	useSub := db.Session(&gorm.Session{NewDB: true}).Table("product_recipe_items AS r").
		Select("r.component_product_id AS component_id, COUNT(*) AS n").
		Joins("JOIN products m ON m.id = r.product_id").
		Where("m.active = ?", true).
		Group("r.component_product_id")
	inner := db.Session(&gorm.Session{NewDB: true}).Table("products AS p").
		Select("p.id AS id, p.sku AS sku, p.name AS name, p.category_id AS category_id, p.unit AS unit, "+
			"p.min_stock AS min_stock, p.active AS active, p.image_updated_at AS image_updated_at, "+
			"COALESCE(s.qty, 0) AS stock, COALESCE(u.n, 0) AS used_in").
		Joins("LEFT JOIN (?) AS s ON s.product_id = p.id", stockSub).
		Joins("LEFT JOIN (?) AS u ON u.component_id = p.id", useSub).
		Where("p.product_kind = ?", common.ProductKindIngredient)
	return db.Session(&gorm.Session{NewDB: true}).Table("(?) AS t", inner)
}

// Predicates on the derived table, shared by the list and the counts.
const (
	predMinus = "t.stock < 0"
	predLow   = "t.min_stock > 0 AND t.stock <= t.min_stock"
	predToBuy = "(t.stock < 0 OR (t.min_stock > 0 AND t.stock <= t.min_stock))"
)

func searchFilter(db *gorm.DB, q *gorm.DB, query string) *gorm.DB {
	query = strings.TrimSpace(query)
	if query == "" {
		return q
	}
	like := "%" + strings.ToLower(query) + "%"
	op := common.LikeOp(db)
	return q.Where("(LOWER(t.name) "+op+" ? OR LOWER(t.sku) "+op+" ?)", like, like)
}

func applyFilter(q *gorm.DB, f inventoryifacev1.IngredientFilter) *gorm.DB {
	if f == inventoryifacev1.IngredientFilter_INGREDIENT_FILTER_ARCHIVED {
		return q.Where("t.active = ?", false)
	}
	q = q.Where("t.active = ?", true)
	switch f {
	case inventoryifacev1.IngredientFilter_INGREDIENT_FILTER_TO_BUY:
		return q.Where(predToBuy)
	case inventoryifacev1.IngredientFilter_INGREDIENT_FILTER_MINUS:
		return q.Where(predMinus)
	case inventoryifacev1.IngredientFilter_INGREDIENT_FILTER_UNUSED:
		return q.Where("t.used_in = 0")
	}
	return q
}

func statusOf(stock, min int64) inventoryifacev1.IngredientStatus {
	switch {
	case stock < 0:
		return inventoryifacev1.IngredientStatus_INGREDIENT_STATUS_MINUS
	case min > 0 && stock <= min:
		return inventoryifacev1.IngredientStatus_INGREDIENT_STATUS_LOW
	}
	return inventoryifacev1.IngredientStatus_INGREDIENT_STATUS_OK
}

// toIngredients converts a page and batch-loads the latest cost and pack unit.
func toIngredients(db *gorm.DB, rows []ingredientRow) ([]*inventoryifacev1.IngredientRow, error) {
	ids := make([]string, 0, len(rows))
	for _, r := range rows {
		ids = append(ids, r.ID)
	}
	costs, err := common.LatestCosts(db, ids)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	packs, err := common.PackUnits(db, ids)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := make([]*inventoryifacev1.IngredientRow, 0, len(rows))
	for _, r := range rows {
		row := &inventoryifacev1.IngredientRow{
			Id:         r.ID,
			Sku:        r.SKU,
			Name:       r.Name,
			CategoryId: common.Deref(r.CategoryID),
			Unit:       r.Unit,
			Stock:      r.Stock,
			MinStock:   r.MinStock,
			UsedIn:     r.UsedIn,
			Status:     statusOf(r.Stock, r.MinStock),
			Active:     r.Active,
			CostDen:    1,
		}
		if c, ok := costs[r.ID]; ok {
			row.CostNum, row.CostDen = c.Num, c.Den
		}
		if pk, ok := packs[r.ID]; ok {
			row.PackUnit, row.PackFactor = pk.Name, pk.Factor
		}
		if r.ImageUpdatedAt != nil {
			row.ImageUpdatedAt = r.ImageUpdatedAt.Unix()
		}
		out = append(out, row)
	}
	return out, nil
}

// oneIngredient reads one INGREDIENT's row (archived too).
func oneIngredient(ctx context.Context, db *gorm.DB, caller auth.Principal, id string) (*inventoryifacev1.IngredientRow, error) {
	db = db.WithContext(ctx)
	p, err := loadProduct(db, id)
	if err != nil {
		return nil, err
	}
	if common.NormalizeProductKind(p.ProductKind) != common.ProductKindIngredient {
		return nil, common.TokenError(connect.CodeFailedPrecondition, TokenNotIngredient)
	}
	wh, err := common.ResolveWarehouse(ctx, db, caller)
	if err != nil {
		return nil, err
	}
	var rows []ingredientRow
	if err := ingredientBase(db, wh).Where("t.id = ?", p.ID).Scan(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out, err := toIngredients(db, rows)
	if err != nil {
		return nil, err
	}
	if len(out) == 0 {
		return nil, common.TokenError(connect.CodeNotFound, TokenProductNotFound)
	}
	return out[0], nil
}
