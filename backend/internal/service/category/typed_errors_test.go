package category_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
)

// A taken category name names the category that has it; archiving one still
// in use says how many products use it; a sub-category cannot be a parent.
// acceptance: ERR-29
func TestTypedErrors_CategoryRefusalsCarryData(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	group := e.create(t, "Minuman", "")
	sub := e.create(t, "Teh", group.Id)

	_, err := e.svc.CreateCategory(e.ctx, connect.NewRequest(&inventoryifacev1.CreateCategoryRequest{Name: "minuman"}))
	requireToken(t, err, connect.CodeAlreadyExists, "category.name_taken")
	taken := errs.CommonOf(err).GetTaken()
	require.Equal(t, "category", taken.GetEntity())
	require.Equal(t, "name", taken.GetField())
	require.Equal(t, "minuman", taken.GetValue())
	require.Equal(t, group.Id, taken.GetOtherId())
	require.Equal(t, "Minuman", taken.GetOtherName())

	_, err = e.svc.CreateCategory(e.ctx, connect.NewRequest(&inventoryifacev1.CreateCategoryRequest{Name: "Teh Hijau", ParentId: sub.Id}))
	requireToken(t, err, connect.CodeInvalidArgument, "category.parent_not_group")
	d, ok := errs.Detail[*inventoryifacev1.CategoryServiceErr](err)
	require.True(t, ok)
	require.Equal(t, sub.Id, d.GetParentNotGroup().GetParentId())
	require.Equal(t, "Teh", d.GetParentNotGroup().GetParentName())

	for i, sku := range []string{"TE-C1", "TE-C2"} {
		p := model.Product{SKU: sku, Name: sku, Unit: "pcs", UnitPrice: 1000 + int64(i), Active: true, CategoryID: &sub.Id}
		require.NoError(t, e.db.Create(&p).Error)
	}
	_, err = e.svc.ArchiveCategory(e.ctx, connect.NewRequest(&inventoryifacev1.ArchiveCategoryRequest{Id: sub.Id}))
	requireToken(t, err, connect.CodeFailedPrecondition, "category.has_products")
	d, ok = errs.Detail[*inventoryifacev1.CategoryServiceErr](err)
	require.True(t, ok)
	require.Equal(t, "Teh", d.GetHasProducts().GetCategoryName())
	require.Equal(t, int64(2), d.GetHasProducts().GetProductCount())

	_, err = e.svc.ArchiveCategory(e.ctx, connect.NewRequest(&inventoryifacev1.ArchiveCategoryRequest{Id: group.Id}))
	requireToken(t, err, connect.CodeFailedPrecondition, "category.has_subcategories")
	d, ok = errs.Detail[*inventoryifacev1.CategoryServiceErr](err)
	require.True(t, ok)
	require.Equal(t, int64(1), d.GetHasSubcategories().GetSubcategoryCount())

	_, err = e.svc.CreateCategory(e.ctx, connect.NewRequest(&inventoryifacev1.CreateCategoryRequest{Name: "X", FoodCostTargetBp: 12000}))
	requireToken(t, err, connect.CodeInvalidArgument, "category.food_cost_target_invalid")
	inv := errs.CommonOf(err).GetInvalidField()
	require.Equal(t, "food_cost_target", inv.GetField())
	require.Equal(t, int64(100), inv.GetMax())
}
