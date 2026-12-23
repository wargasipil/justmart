package recipe

import (
	"strings"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
)

// The recipes' typed errors (docs/errors.md, card E5): the token stays the
// Connect message; the detail is RecipeServiceErr or a shared CommonErr. Field
// names follow the token catalog (component, qty, min_stock).

func recipeErr(code connect.Code, token string, e *inventoryifacev1.RecipeServiceErr) *connect.Error {
	return errs.New(code, token, e)
}

func errProductNotFound(id string) *connect.Error {
	return errs.NotFound(TokenProductNotFound, "product", strings.TrimSpace(id), "")
}

func errNotItem(p *model.Product) *connect.Error {
	return recipeErr(connect.CodeFailedPrecondition, TokenNotItem, &inventoryifacev1.RecipeServiceErr{
		Error: &inventoryifacev1.RecipeServiceErr_NotItem{NotItem: &inventoryifacev1.NotMenuItemErr{ProductId: p.ID, ProductName: p.Name}},
	})
}

func errNotIngredient(p *model.Product) *connect.Error {
	return recipeErr(connect.CodeFailedPrecondition, TokenNotIngredient, &inventoryifacev1.RecipeServiceErr{
		Error: &inventoryifacev1.RecipeServiceErr_NotIngredient{NotIngredient: &inventoryifacev1.NotIngredientErr{ProductId: p.ID, ProductName: p.Name}},
	})
}

func errQty() *connect.Error {
	return errs.Invalid(TokenQtyInvalid, &errorifacev1.InvalidFieldErr{Field: "qty", Rule: "range", Min: 1, Max: MaxQtyBase})
}

func errSelf(p *model.Product) *connect.Error {
	return recipeErr(connect.CodeInvalidArgument, TokenSelf, &inventoryifacev1.RecipeServiceErr{
		Error: &inventoryifacev1.RecipeServiceErr_Self{Self: &inventoryifacev1.ComponentSelfErr{ProductId: p.ID, ProductName: p.Name}},
	})
}

func errCopySelf(p *model.Product) *connect.Error {
	return recipeErr(connect.CodeInvalidArgument, TokenSelf, &inventoryifacev1.RecipeServiceErr{
		Error: &inventoryifacev1.RecipeServiceErr_CopySelf{CopySelf: &inventoryifacev1.CopySelfErr{ProductId: p.ID, ProductName: p.Name}},
	})
}

func errComponentHasRecipe(c *model.Product) *connect.Error {
	return recipeErr(connect.CodeFailedPrecondition, TokenComponentHasRecipe, &inventoryifacev1.RecipeServiceErr{
		Error: &inventoryifacev1.RecipeServiceErr_ComponentHasRecipe{ComponentHasRecipe: &inventoryifacev1.ComponentHasRecipeErr{ComponentId: c.ID, ComponentName: c.Name}},
	})
}

func errUsedAsComponent(tx *gorm.DB, itemID string) *connect.Error {
	var p model.Product
	_ = tx.Select("id", "name").Where("id = ?", itemID).Limit(1).Find(&p).Error
	return recipeErr(connect.CodeFailedPrecondition, TokenUsedAsComponent, &inventoryifacev1.RecipeServiceErr{
		Error: &inventoryifacev1.RecipeServiceErr_UsedAsComponent{UsedAsComponent: &inventoryifacev1.UsedAsComponentErr{ProductId: itemID, ProductName: p.Name}},
	})
}

func errComponentTaken(c *model.Product) *connect.Error {
	return recipeErr(connect.CodeAlreadyExists, TokenComponentTaken, &inventoryifacev1.RecipeServiceErr{
		Error: &inventoryifacev1.RecipeServiceErr_ComponentTaken{ComponentTaken: &inventoryifacev1.ComponentTakenErr{ComponentId: c.ID, ComponentName: c.Name}},
	})
}

func errTargetNotEmpty(p *model.Product) *connect.Error {
	return recipeErr(connect.CodeFailedPrecondition, TokenTargetNotEmpty, &inventoryifacev1.RecipeServiceErr{
		Error: &inventoryifacev1.RecipeServiceErr_TargetNotEmpty{TargetNotEmpty: &inventoryifacev1.RecipeTargetNotEmptyErr{ProductId: p.ID, ProductName: p.Name}},
	})
}

func errSourceEmpty(p *model.Product) *connect.Error {
	return recipeErr(connect.CodeFailedPrecondition, TokenSourceEmpty, &inventoryifacev1.RecipeServiceErr{
		Error: &inventoryifacev1.RecipeServiceErr_SourceEmpty{SourceEmpty: &inventoryifacev1.SourceEmptyErr{ProductId: p.ID, ProductName: p.Name}},
	})
}

func errSellTime(from, until string) *connect.Error {
	return recipeErr(connect.CodeInvalidArgument, TokenSellTimeInvalid, &inventoryifacev1.RecipeServiceErr{
		Error: &inventoryifacev1.RecipeServiceErr_SellTimeInvalid{SellTimeInvalid: &inventoryifacev1.SellTimeInvalidErr{SellFrom: from, SellUntil: until}},
	})
}
