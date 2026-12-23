package category

import (
	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
)

// The category service's typed errors (docs/errors.md, card E3).

func categoryErr(code connect.Code, token string, e *inventoryifacev1.CategoryServiceErr) *connect.Error {
	return errs.New(code, token, e)
}

func errHasProducts(c *model.Category, n int64) *connect.Error {
	return categoryErr(connect.CodeFailedPrecondition, "category.has_products", &inventoryifacev1.CategoryServiceErr{
		Error: &inventoryifacev1.CategoryServiceErr_HasProducts{HasProducts: &inventoryifacev1.CategoryHasProductsErr{
			CategoryId: c.ID, CategoryName: c.Name, ProductCount: n,
		}},
	})
}

func errHasSubcategories(c *model.Category, n int64) *connect.Error {
	return categoryErr(connect.CodeFailedPrecondition, "category.has_subcategories", &inventoryifacev1.CategoryServiceErr{
		Error: &inventoryifacev1.CategoryServiceErr_HasSubcategories{HasSubcategories: &inventoryifacev1.CategoryHasSubcategoriesErr{
			CategoryId: c.ID, CategoryName: c.Name, SubcategoryCount: n,
		}},
	})
}

func errGroupHasSubcategories(db *gorm.DB, selfID string, n int64) *connect.Error {
	var c model.Category
	_ = db.Select("id", "name").Where("id = ?", selfID).Limit(1).Find(&c).Error
	return categoryErr(connect.CodeFailedPrecondition, "category.group_has_subcategories", &inventoryifacev1.CategoryServiceErr{
		Error: &inventoryifacev1.CategoryServiceErr_GroupHasSubcategories{GroupHasSubcategories: &inventoryifacev1.CategoryHasSubcategoriesErr{
			CategoryId: selfID, CategoryName: c.Name, SubcategoryCount: n,
		}},
	})
}

func errParentNotGroup(p *model.Category) *connect.Error {
	return categoryErr(connect.CodeInvalidArgument, "category.parent_not_group", &inventoryifacev1.CategoryServiceErr{
		Error: &inventoryifacev1.CategoryServiceErr_ParentNotGroup{ParentNotGroup: &inventoryifacev1.ParentNotGroupErr{
			ParentId: p.ID, ParentName: p.Name,
		}},
	})
}

func errParentInvalid(parentID string) *connect.Error {
	return categoryErr(connect.CodeInvalidArgument, "category.parent_invalid", &inventoryifacev1.CategoryServiceErr{
		Error: &inventoryifacev1.CategoryServiceErr_ParentInvalid{ParentInvalid: &inventoryifacev1.ParentInvalidErr{ParentId: parentID}},
	})
}
