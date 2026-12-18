package category

import (
	"context"

	"connectrpc.com/connect"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// CreateCategory adds a group (no parent) or a sub-category under a group.
func (s *CategoryService) CreateCategory(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.CreateCategoryRequest],
) (*connect.Response[inventoryifacev1.CreateCategoryResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	f, err := readForm(req.Msg.Name, req.Msg.ParentId, req.Msg.Note, req.Msg.PrescriptionOnly)
	if err != nil {
		return nil, err
	}
	if err := checkFoodCostTarget(req.Msg.FoodCostTargetBp); err != nil {
		return nil, err
	}
	db := s.db.WithContext(ctx)
	if err := assertParent(db, f.parentID, ""); err != nil {
		return nil, err
	}
	if err := assertUniqueName(db, f.name, f.parentID, ""); err != nil {
		return nil, err
	}
	c := model.Category{
		Name:             f.name,
		ParentID:         ref(f.parentID),
		Note:             f.note,
		PrescriptionOnly: f.prescriptionOnly,
		FoodCostTargetBP: req.Msg.FoodCostTargetBp,
		Active:           true,
		CreatedBy:        ref(caller.UserID),
	}
	if err := db.Create(&c).Error; err != nil {
		// Backstop for a race that lost the pre-check: re-check rather than
		// report every insert failure as a duplicate.
		if e := assertUniqueName(db, f.name, f.parentID, ""); e != nil {
			return nil, e
		}
		return nil, common.AsConnectErr(err)
	}
	out, err := s.toProto(ctx, &c)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&inventoryifacev1.CreateCategoryResponse{Category: out}), nil
}
