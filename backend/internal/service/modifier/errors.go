package modifier

import (
	"strings"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
)

// The menu options' typed errors (docs/errors.md, card E5): the token stays the
// Connect message; the detail is ModifierServiceErr (its case messages are
// shared with RecipeServiceErr) or a shared CommonErr. Field names follow the
// token catalog (name, max, price, component, qty).

func modErr(code connect.Code, token string, e *inventoryifacev1.ModifierServiceErr) *connect.Error {
	return errs.New(code, token, e)
}

func errName(token, n string) *connect.Error {
	if n == "" {
		return errs.Required(token, "name")
	}
	return errs.Invalid(token, &errorifacev1.InvalidFieldErr{Field: "name", Rule: "max_len", Max: MaxNameLen})
}

func errProductNotFound(id string) *connect.Error {
	return errs.NotFound(TokenProductNotFound, "product", strings.TrimSpace(id), "")
}

func errNotItem(p *model.Product) *connect.Error {
	return modErr(connect.CodeFailedPrecondition, TokenNotItem, &inventoryifacev1.ModifierServiceErr{
		Error: &inventoryifacev1.ModifierServiceErr_NotItem{NotItem: &inventoryifacev1.NotMenuItemErr{ProductId: p.ID, ProductName: p.Name}},
	})
}

func errGroupNameTaken(tx *gorm.DB, productID, name, except string) *connect.Error {
	var rows []model.MenuOptionGroup
	q := tx.Select("id", "name").Where("product_id = ?", productID)
	if except != "" {
		q = q.Where("id <> ?", except)
	}
	_ = q.Find(&rows).Error
	for _, r := range rows {
		if strings.EqualFold(r.Name, name) {
			return errs.Taken(TokenGroupNameTaken, "option_group", "name", name, r.ID, r.Name)
		}
	}
	return errs.Taken(TokenGroupNameTaken, "option_group", "name", name, "", "")
}

func errOptionNameTaken(tx *gorm.DB, groupID, name, except string) *connect.Error {
	var rows []model.MenuOption
	q := tx.Select("id", "name").Where("group_id = ?", groupID)
	if except != "" {
		q = q.Where("id <> ?", except)
	}
	_ = q.Find(&rows).Error
	for _, r := range rows {
		if strings.EqualFold(r.Name, name) {
			return errs.Taken(TokenOptionNameTaken, "option", "name", name, r.ID, r.Name)
		}
	}
	return errs.Taken(TokenOptionNameTaken, "option", "name", name, "", "")
}

func errTooManyDefaults(g *model.MenuOptionGroup, max int32) *connect.Error {
	return modErr(connect.CodeFailedPrecondition, TokenTooManyDefaults, &inventoryifacev1.ModifierServiceErr{
		Error: &inventoryifacev1.ModifierServiceErr_TooManyDefaults{TooManyDefaults: &inventoryifacev1.TooManyDefaultsErr{
			GroupId: g.ID, GroupName: g.Name, MaxSelect: max,
		}},
	})
}

func errQty() *connect.Error {
	return errs.Invalid(TokenQtyInvalid, &errorifacev1.InvalidFieldErr{Field: "qty", Rule: "range", Min: 1, Max: MaxQtyBase})
}

func errComponentNotFound(id string) *connect.Error {
	return errs.NotFound(TokenComponentNotFound, "product", strings.TrimSpace(id), "")
}

func errSelf(p *model.Product) *connect.Error {
	return modErr(connect.CodeInvalidArgument, TokenSelf, &inventoryifacev1.ModifierServiceErr{
		Error: &inventoryifacev1.ModifierServiceErr_Self{Self: &inventoryifacev1.ComponentSelfErr{ProductId: p.ID, ProductName: p.Name}},
	})
}

func errCopySelf(p *model.Product) *connect.Error {
	return modErr(connect.CodeInvalidArgument, TokenSelf, &inventoryifacev1.ModifierServiceErr{
		Error: &inventoryifacev1.ModifierServiceErr_CopySelf{CopySelf: &inventoryifacev1.CopySelfErr{ProductId: p.ID, ProductName: p.Name}},
	})
}

func errComponentHasRecipe(c *model.Product) *connect.Error {
	return modErr(connect.CodeFailedPrecondition, TokenComponentHasRecipe, &inventoryifacev1.ModifierServiceErr{
		Error: &inventoryifacev1.ModifierServiceErr_ComponentHasRecipe{ComponentHasRecipe: &inventoryifacev1.ComponentHasRecipeErr{ComponentId: c.ID, ComponentName: c.Name}},
	})
}

func errComponentTaken(c *model.Product) *connect.Error {
	return modErr(connect.CodeAlreadyExists, TokenComponentTaken, &inventoryifacev1.ModifierServiceErr{
		Error: &inventoryifacev1.ModifierServiceErr_ComponentTaken{ComponentTaken: &inventoryifacev1.ComponentTakenErr{ComponentId: c.ID, ComponentName: c.Name}},
	})
}

func errSourceEmpty(p *model.Product) *connect.Error {
	return modErr(connect.CodeFailedPrecondition, TokenSourceEmpty, &inventoryifacev1.ModifierServiceErr{
		Error: &inventoryifacev1.ModifierServiceErr_SourceEmpty{SourceEmpty: &inventoryifacev1.SourceEmptyErr{ProductId: p.ID, ProductName: p.Name}},
	})
}
