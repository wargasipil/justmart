package modifier

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// UpdateOptionGroup renames a group and changes its rules. Lowering the
// maximum below the defaults it holds is refused (modifier.too_many_defaults);
// a group turned pick-one keeps only its first default.
func (s *ModifierService) UpdateOptionGroup(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.UpdateOptionGroupRequest],
) (*connect.Response[inventoryifacev1.UpdateOptionGroupResponse], error) {
	name, err := cleanName(req.Msg.Name, TokenGroupNameInvalid)
	if err != nil {
		return nil, err
	}
	if err := checkMax(req.Msg.MaxSelect); err != nil {
		return nil, err
	}
	var productID string
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		g, err := loadGroup(tx, req.Msg.Id)
		if err != nil {
			return err
		}
		productID = g.ProductID
		taken, err := groupNameTaken(tx, g.ProductID, name, g.ID)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if taken {
			return common.TokenError(connect.CodeAlreadyExists, TokenGroupNameTaken)
		}
		var defaults []model.MenuOption
		if err := tx.Where("group_id = ? AND is_default = ?", g.ID, true).Order("sort_order, created_at, id").Find(&defaults).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if req.Msg.MaxSelect == 1 && len(defaults) > 1 {
			if err := tx.Model(&model.MenuOption{}).Where("group_id = ? AND id <> ?", g.ID, defaults[0].ID).
				Update("is_default", false).Error; err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
		} else if len(defaults) > int(req.Msg.MaxSelect) {
			return common.TokenError(connect.CodeFailedPrecondition, TokenTooManyDefaults)
		}
		return tx.Model(g).Updates(map[string]any{"name": name, "required": req.Msg.Required, "max_select": req.Msg.MaxSelect}).Error
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	out, err := view(ctx, s.db, productID)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&inventoryifacev1.UpdateOptionGroupResponse{Options: out}), nil
}
