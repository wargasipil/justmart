package modifier

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// DeleteOptionGroup removes a group with its options and their ingredients.
// Sale lines keep the names and prices they were rung up with.
func (s *ModifierService) DeleteOptionGroup(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.DeleteOptionGroupRequest],
) (*connect.Response[inventoryifacev1.DeleteOptionGroupResponse], error) {
	var productID string
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		g, err := loadGroup(tx, req.Msg.Id)
		if err != nil {
			return err
		}
		productID = g.ProductID
		return deleteGroups(tx, []string{g.ID})
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	out, err := view(ctx, s.db, productID)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&inventoryifacev1.DeleteOptionGroupResponse{Options: out}), nil
}

// deleteGroups removes groups explicitly child-first (sale lines' option_id is
// cleared), so it does not lean on each engine's cascade.
func deleteGroups(tx *gorm.DB, groupIDs []string) error {
	var optIDs []string
	if err := tx.Model(&model.MenuOption{}).Where("group_id IN ?", groupIDs).Pluck("id", &optIDs).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	if err := deleteOptions(tx, optIDs); err != nil {
		return err
	}
	if err := tx.Where("id IN ?", groupIDs).Delete(&model.MenuOptionGroup{}).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	return nil
}

func deleteOptions(tx *gorm.DB, optionIDs []string) error {
	if len(optionIDs) == 0 {
		return nil
	}
	if err := tx.Model(&model.SaleItemOption{}).Where("option_id IN ?", optionIDs).Update("option_id", nil).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	if err := tx.Where("option_id IN ?", optionIDs).Delete(&model.MenuOptionIngredient{}).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	if err := tx.Where("id IN ?", optionIDs).Delete(&model.MenuOption{}).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	return nil
}
