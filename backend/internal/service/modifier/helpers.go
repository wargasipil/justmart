package modifier

import (
	"context"
	"errors"
	"strings"
	"unicode/utf8"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// Stable tokens (frontends map them in their server-error catalogs).
const (
	TokenProductNotFound    = "modifier.product_not_found"
	TokenNotItem            = "modifier.product_not_item"
	TokenGroupNotFound      = "modifier.group_not_found"
	TokenGroupNameInvalid   = "modifier.group_name_invalid"
	TokenGroupNameTaken     = "modifier.group_name_taken"
	TokenMaxInvalid         = "modifier.max_invalid"
	TokenOptionNotFound     = "modifier.option_not_found"
	TokenOptionNameInvalid  = "modifier.option_name_invalid"
	TokenOptionNameTaken    = "modifier.option_name_taken"
	TokenPriceInvalid       = "modifier.price_invalid"
	TokenTooManyDefaults    = "modifier.too_many_defaults"
	TokenComponentNotFound  = "modifier.component_not_found"
	TokenComponentArchived  = "modifier.component_archived"
	TokenSelf               = "modifier.self"
	TokenComponentHasRecipe = "modifier.component_has_recipe"
	TokenComponentTaken     = "modifier.component_taken"
	TokenQtyInvalid         = "modifier.qty_invalid"
	TokenIngredientNotFound = "modifier.ingredient_not_found"
	TokenSourceEmpty        = "modifier.source_empty"
)

// Bounds: typo guards, not business rules.
const (
	MaxNameLen    = 40
	MaxSelect     = 20
	MaxPriceDelta = 100_000_000
	MaxQtyBase    = 1_000_000
)

// cleanName trims and folds inner whitespace; "" or too long is refused.
func cleanName(s, token string) (string, error) {
	n := strings.Join(strings.Fields(s), " ")
	if n == "" || utf8.RuneCountInString(n) > MaxNameLen {
		return "", common.TokenError(connect.CodeInvalidArgument, token)
	}
	return n, nil
}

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

// loadDish loads a product that may carry options (an ITEM).
func loadDish(db *gorm.DB, id string) (*model.Product, error) {
	p, err := loadProduct(db, id)
	if err != nil {
		return nil, err
	}
	if common.NormalizeProductKind(p.ProductKind) != common.ProductKindItem {
		return nil, common.TokenError(connect.CodeFailedPrecondition, TokenNotItem)
	}
	return p, nil
}

func loadGroup(db *gorm.DB, id string) (*model.MenuOptionGroup, error) {
	var g model.MenuOptionGroup
	if err := db.Where("id = ?", strings.TrimSpace(id)).First(&g).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, common.TokenError(connect.CodeNotFound, TokenGroupNotFound)
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &g, nil
}

func loadOption(db *gorm.DB, id string) (*model.MenuOption, *model.MenuOptionGroup, error) {
	var o model.MenuOption
	if err := db.Where("id = ?", strings.TrimSpace(id)).First(&o).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil, common.TokenError(connect.CodeNotFound, TokenOptionNotFound)
		}
		return nil, nil, connect.NewError(connect.CodeInternal, err)
	}
	g, err := loadGroup(db, o.GroupID)
	if err != nil {
		return nil, nil, err
	}
	return &o, g, nil
}

// groupNameTaken: another group of the dish has this name (any case).
func groupNameTaken(db *gorm.DB, productID, name, exceptID string) (bool, error) {
	var names []string
	q := db.Model(&model.MenuOptionGroup{}).Where("product_id = ?", productID)
	if exceptID != "" {
		q = q.Where("id <> ?", exceptID)
	}
	if err := q.Pluck("name", &names).Error; err != nil {
		return false, err
	}
	for _, n := range names {
		if strings.EqualFold(n, name) {
			return true, nil
		}
	}
	return false, nil
}

// optionNameTaken: another option of the group has this name (any case).
func optionNameTaken(db *gorm.DB, groupID, name, exceptID string) (bool, error) {
	var names []string
	q := db.Model(&model.MenuOption{}).Where("group_id = ?", groupID)
	if exceptID != "" {
		q = q.Where("id <> ?", exceptID)
	}
	if err := q.Pluck("name", &names).Error; err != nil {
		return false, err
	}
	for _, n := range names {
		if strings.EqualFold(n, name) {
			return true, nil
		}
	}
	return false, nil
}

// applyDefault keeps a group's defaults within its rules after option
// optionID becomes a default: a pick-one group keeps only it, a multi group
// may hold at most max_select defaults.
func applyDefault(tx *gorm.DB, g *model.MenuOptionGroup, optionID string) error {
	if g.MaxSelect <= 1 {
		return tx.Model(&model.MenuOption{}).Where("group_id = ? AND id <> ?", g.ID, optionID).
			Update("is_default", false).Error
	}
	var n int64
	if err := tx.Model(&model.MenuOption{}).Where("group_id = ? AND is_default = ?", g.ID, true).Count(&n).Error; err != nil {
		return err
	}
	if n > int64(g.MaxSelect) {
		return common.TokenError(connect.CodeFailedPrecondition, TokenTooManyDefaults)
	}
	return nil
}

func nextSort(db *gorm.DB, m any, where string, arg any) (int32, error) {
	var next int32
	err := db.Model(m).Where(where, arg).Select("COALESCE(MAX(sort_order), 0) + 1").Scan(&next).Error
	return next, err
}

func checkPrice(p int64) error {
	if p < 0 || p > MaxPriceDelta {
		return common.TokenError(connect.CodeInvalidArgument, TokenPriceInvalid)
	}
	return nil
}

func checkMax(m int32) error {
	if m < 1 || m > MaxSelect {
		return common.TokenError(connect.CodeInvalidArgument, TokenMaxInvalid)
	}
	return nil
}

// checkComponent: an option's ingredient is an active product, not the dish,
// with no recipe of its own (one level deep, like a recipe line).
func checkComponent(tx *gorm.DB, dishID, componentID string) (*model.Product, error) {
	c, err := loadProduct(tx, componentID)
	if err != nil {
		if connect.CodeOf(err) == connect.CodeNotFound {
			return nil, common.TokenError(connect.CodeNotFound, TokenComponentNotFound)
		}
		return nil, err
	}
	if c.ID == dishID {
		return nil, common.TokenError(connect.CodeInvalidArgument, TokenSelf)
	}
	if !c.Active {
		return nil, common.TokenError(connect.CodeFailedPrecondition, TokenComponentArchived)
	}
	has, err := common.ExistsBy(tx, &model.ProductRecipeItem{}, "product_id = ?", c.ID)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if has {
		return nil, common.TokenError(connect.CodeFailedPrecondition, TokenComponentHasRecipe)
	}
	return c, nil
}

// view builds a dish's groups and options, in order, with each option's
// ingredients costed at their latest purchase price.
func view(ctx context.Context, db *gorm.DB, productID string) (*inventoryifacev1.MenuOptions, error) {
	db = db.WithContext(ctx)
	out := &inventoryifacev1.MenuOptions{ProductId: productID}
	var groups []model.MenuOptionGroup
	if err := db.Where("product_id = ?", productID).Order("sort_order, created_at, id").Find(&groups).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if len(groups) == 0 {
		return out, nil
	}
	gids := make([]string, len(groups))
	for i, g := range groups {
		gids[i] = g.ID
	}
	var opts []model.MenuOption
	if err := db.Where("group_id IN ?", gids).Order("sort_order, created_at, id").Find(&opts).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	oids := make([]string, len(opts))
	for i, o := range opts {
		oids[i] = o.ID
	}
	lines, err := common.OptionIngredientsFor(db, oids)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	var compIDs []string
	for _, ls := range lines {
		for _, l := range ls {
			compIDs = append(compIDs, l.ComponentProductID)
		}
	}
	comps := map[string]model.Product{}
	if len(compIDs) > 0 {
		var rows []model.Product
		if err := db.Where("id IN ?", compIDs).Find(&rows).Error; err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		for _, r := range rows {
			comps[r.ID] = r
		}
	}
	costs, err := common.LatestCosts(db, compIDs)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	byGroup := map[string]*inventoryifacev1.MenuOptionGroup{}
	for _, g := range groups {
		pg := &inventoryifacev1.MenuOptionGroup{
			Id: g.ID, ProductId: g.ProductID, Name: g.Name, Required: g.Required, MaxSelect: g.MaxSelect, SortOrder: g.SortOrder,
		}
		byGroup[g.ID] = pg
		out.Groups = append(out.Groups, pg)
	}
	for _, o := range opts {
		po := &inventoryifacev1.MenuOption{
			Id: o.ID, GroupId: o.GroupID, Name: o.Name, PriceDelta: o.PriceDelta, SoldOut: o.SoldOut, IsDefault: o.IsDefault, SortOrder: o.SortOrder,
		}
		for _, l := range lines[o.ID] {
			c := comps[l.ComponentProductID]
			cost := costs[l.ComponentProductID]
			pl := &inventoryifacev1.MenuOptionIngredient{
				Id: l.ID, OptionId: o.ID, ComponentId: l.ComponentProductID, ComponentName: c.Name, Unit: c.Unit,
				QtyBase: l.QtyBase, LineCost: cost.Of(l.QtyBase),
			}
			if !cost.Known() {
				po.CostMissing = true
			}
			po.Cost += pl.LineCost
			po.Ingredients = append(po.Ingredients, pl)
		}
		if g := byGroup[o.GroupID]; g != nil {
			g.Options = append(g.Options, po)
		}
	}
	return out, nil
}
