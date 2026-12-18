package category_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
)

// acceptance: RESTO-13
func TestCategory_FoodCostTarget(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	r, err := e.svc.CreateCategory(e.ctx, connect.NewRequest(&inventoryifacev1.CreateCategoryRequest{Name: "Makanan", FoodCostTargetBp: 3500}))
	require.NoError(t, err)
	require.Equal(t, int32(3500), r.Msg.Category.FoodCostTargetBp)

	// An edit that does not send the field keeps it (older callers).
	up, err := e.svc.UpdateCategory(e.ctx, connect.NewRequest(&inventoryifacev1.UpdateCategoryRequest{Id: r.Msg.Category.Id, Name: "Makanan berat"}))
	require.NoError(t, err)
	require.Equal(t, int32(3500), up.Msg.Category.FoodCostTargetBp)
	v := int32(3000)
	up, err = e.svc.UpdateCategory(e.ctx, connect.NewRequest(&inventoryifacev1.UpdateCategoryRequest{Id: r.Msg.Category.Id, Name: "Makanan berat", FoodCostTargetBp: &v}))
	require.NoError(t, err)
	require.Equal(t, int32(3000), up.Msg.Category.FoodCostTargetBp)

	bad := int32(10001)
	_, err = e.svc.UpdateCategory(e.ctx, connect.NewRequest(&inventoryifacev1.UpdateCategoryRequest{Id: r.Msg.Category.Id, Name: "X", FoodCostTargetBp: &bad}))
	requireToken(t, err, connect.CodeInvalidArgument, "category.food_cost_target_invalid")
	_, err = e.svc.CreateCategory(e.ctx, connect.NewRequest(&inventoryifacev1.CreateCategoryRequest{Name: "Minuman", FoodCostTargetBp: -1}))
	requireToken(t, err, connect.CodeInvalidArgument, "category.food_cost_target_invalid")
}
