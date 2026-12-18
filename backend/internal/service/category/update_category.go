package category

import (
	"context"

	"connectrpc.com/connect"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// UpdateCategory is a full replace of name / parent / note / prescription
// flag. Moving it is allowed within the two-level rule (assertParent). An
// archived category can be edited too; its name is only checked against the
// ACTIVE siblings when it is unarchived.
func (s *CategoryService) UpdateCategory(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.UpdateCategoryRequest],
) (*connect.Response[inventoryifacev1.UpdateCategoryResponse], error) {
	c, err := s.load(ctx, req.Msg.Id)
	if err != nil {
		return nil, err
	}
	f, err := readForm(req.Msg.Name, req.Msg.ParentId, req.Msg.Note, req.Msg.PrescriptionOnly)
	if err != nil {
		return nil, err
	}
	db := s.db.WithContext(ctx)
	// Only a CHANGED parent is checked, so a sub-category whose group was
	// archived later can still be renamed without being forced to move.
	if f.parentID != deref(c.ParentID) {
		if err := assertParent(db, f.parentID, c.ID); err != nil {
			return nil, err
		}
	}
	if c.Active {
		if err := assertUniqueName(db, f.name, f.parentID, c.ID); err != nil {
			return nil, err
		}
	}
	updates := map[string]any{
		"name":              f.name,
		"parent_id":         ref(f.parentID),
		"note":              f.note,
		"prescription_only": f.prescriptionOnly,
	}
	if req.Msg.FoodCostTargetBp != nil {
		if err := checkFoodCostTarget(*req.Msg.FoodCostTargetBp); err != nil {
			return nil, err
		}
		updates["food_cost_target_bp"] = *req.Msg.FoodCostTargetBp
	}
	if err := db.Model(c).Updates(updates).Error; err != nil {
		if c.Active {
			if e := assertUniqueName(db, f.name, f.parentID, c.ID); e != nil {
				return nil, e
			}
		}
		return nil, common.AsConnectErr(err)
	}
	c, err = s.load(ctx, c.ID)
	if err != nil {
		return nil, err
	}
	out, err := s.toProto(ctx, c)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&inventoryifacev1.UpdateCategoryResponse{Category: out}), nil
}
