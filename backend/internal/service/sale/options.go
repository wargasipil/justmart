package sale

import (
	"context"
	"sort"
	"strings"
	"unicode/utf8"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"

	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// Menu options on a sale line (card R6). AddItem and SetItemOptions resolve
// the picks against the dish's groups here; CompleteSale draws the picked
// options' ingredients beside the dish's recipe (recipe.go).

// Stable tokens (frontends map them in their server-error catalogs).
const (
	OptionInvalidToken       = "sale.option_invalid"        // not an option of this dish, or picked twice
	OptionRequiredToken      = "sale.option_required"       // a required group has no pick
	OptionTooManyToken       = "sale.option_too_many"       // more picks in a group than it allows
	OptionSoldOutToken       = "sale.option_sold_out"       // the option is marked Habis
	OptionsNotAvailableToken = "sale.options_not_available" // options sent to a shop that has none (not a restaurant)
	NoteTooLongToken         = "sale.note_too_long"
)

// linePicks is what a line's picks resolve to.
type linePicks struct {
	options []model.SaleItemOption // in group order, then option order
	price   int64                  // Σ price_delta per selling unit
	key     string                 // sorted option ids + "|" + note
	note    string
}

// normalizeNote trims a kitchen note and bounds it.
func normalizeNote(note string) (string, error) {
	n := strings.Join(strings.Fields(note), " ")
	if utf8.RuneCountInString(n) > common.MaxNoteLen {
		return "", errMaxLen(NoteTooLongToken, "note", common.MaxNoteLen)
	}
	return n, nil
}

// resolvePicks checks a line's picks against the dish's option groups and
// freezes them. With chosen false and no picks (a scan, a copied cart) every
// group's default options are picked. Outside a restaurant a dish has no
// options: picks are refused and the groups are not read.
func resolvePicks(ctx context.Context, tx *gorm.DB, product *model.Product, optionIDs []string, chosen bool, note string) (*linePicks, error) {
	n, err := normalizeNote(note)
	if err != nil {
		return nil, err
	}
	out := &linePicks{note: n}
	if !common.OptionsActive(ctx, tx) {
		if len(optionIDs) > 0 {
			return nil, saleErr(connect.CodeFailedPrecondition, OptionsNotAvailableToken, &posifacev1.SaleServiceErr{
				Error: &posifacev1.SaleServiceErr_OptionsNotAvailable{OptionsNotAvailable: &posifacev1.OptionsNotAvailableErr{}},
			})
		}
		out.key = keyOf(nil, n)
		return out, nil
	}
	var groups []model.MenuOptionGroup
	if err := tx.Where("product_id = ?", product.ID).Order("sort_order, created_at, id").Find(&groups).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if len(groups) == 0 {
		if len(optionIDs) > 0 {
			return nil, errOptionInvalid(product.ID, product.Name)
		}
		out.key = keyOf(nil, n)
		return out, nil
	}
	gids := make([]string, len(groups))
	for i, g := range groups {
		gids[i] = g.ID
	}
	var opts []model.MenuOption
	if err := tx.Where("group_id IN ?", gids).Order("sort_order, created_at, id").Find(&opts).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	byID := make(map[string]model.MenuOption, len(opts))
	for _, o := range opts {
		byID[o.ID] = o
	}
	picked := map[string]bool{}
	if len(optionIDs) == 0 && !chosen {
		for _, o := range opts {
			if o.IsDefault && !o.SoldOut {
				picked[o.ID] = true
			}
		}
	}
	for _, id := range optionIDs {
		id = strings.TrimSpace(id)
		if _, ok := byID[id]; !ok || picked[id] {
			return nil, errOptionInvalid(product.ID, product.Name)
		}
		if byID[id].SoldOut {
			return nil, saleErr(connect.CodeFailedPrecondition, OptionSoldOutToken, &posifacev1.SaleServiceErr{
				Error: &posifacev1.SaleServiceErr_OptionSoldOut{OptionSoldOut: &posifacev1.OptionSoldOutErr{OptionId: id, OptionName: byID[id].Name}},
			})
		}
		picked[id] = true
	}
	ids := make([]string, 0, len(picked))
	for _, g := range groups {
		count := int32(0)
		for _, o := range opts {
			if o.GroupID != g.ID || !picked[o.ID] {
				continue
			}
			count++
			oid := o.ID
			out.options = append(out.options, model.SaleItemOption{
				OptionID:   &oid,
				GroupName:  g.Name,
				Name:       o.Name,
				PriceDelta: o.PriceDelta,
				SortOrder:  int32(len(out.options)),
			})
			out.price += o.PriceDelta
			ids = append(ids, o.ID)
		}
		if count > g.MaxSelect {
			return nil, saleErr(connect.CodeInvalidArgument, OptionTooManyToken, &posifacev1.SaleServiceErr{
				Error: &posifacev1.SaleServiceErr_OptionTooMany{OptionTooMany: &posifacev1.OptionTooManyErr{GroupName: g.Name, Max: g.MaxSelect}},
			})
		}
		if g.Required && count == 0 {
			return nil, saleErr(connect.CodeFailedPrecondition, OptionRequiredToken, &posifacev1.SaleServiceErr{
				Error: &posifacev1.SaleServiceErr_OptionRequired{OptionRequired: &posifacev1.OptionRequiredErr{GroupName: g.Name}},
			})
		}
	}
	out.key = keyOf(ids, n)
	return out, nil
}

// keyOf: the line identity of a set of picks and a note ("" = none of either,
// the key every line had before options).
func keyOf(optionIDs []string, note string) string {
	if len(optionIDs) == 0 && note == "" {
		return ""
	}
	ids := append([]string(nil), optionIDs...)
	sort.Strings(ids)
	return strings.Join(ids, ",") + "|" + note
}

// pickedIngredients: per sale line, the ingredient lines of the options it
// picked (an option deleted since has none any more).
func pickedIngredients(tx *gorm.DB, items []model.SaleItem) (map[string][]model.MenuOptionIngredient, error) {
	out := map[string][]model.MenuOptionIngredient{}
	if len(items) == 0 {
		return out, nil
	}
	ids := make([]string, len(items))
	for i := range items {
		ids[i] = items[i].ID
	}
	var picked []model.SaleItemOption
	if err := tx.Where("sale_item_id IN ? AND option_id IS NOT NULL", ids).Order("sort_order, id").Find(&picked).Error; err != nil {
		return nil, err
	}
	optIDs := make([]string, 0, len(picked))
	for _, p := range picked {
		optIDs = append(optIDs, *p.OptionID)
	}
	lines, err := common.OptionIngredientsFor(tx, optIDs)
	if err != nil {
		return nil, err
	}
	for _, p := range picked {
		out[p.SaleItemID] = append(out[p.SaleItemID], lines[*p.OptionID]...)
	}
	return out, nil
}

// withItems preloads a sale's lines with their picked options, in order.
func withItems(q *gorm.DB) *gorm.DB {
	return q.Preload("Items").Preload("Items.Options", func(o *gorm.DB) *gorm.DB { return o.Order("sort_order, id") })
}

// writePicks replaces a line's stored options with the resolved picks.
func writePicks(tx *gorm.DB, itemID string, p *linePicks) error {
	if err := tx.Where("sale_item_id = ?", itemID).Delete(&model.SaleItemOption{}).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	for i := range p.options {
		o := p.options[i]
		o.SaleItemID = itemID
		if err := tx.Create(&o).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
	}
	return nil
}
