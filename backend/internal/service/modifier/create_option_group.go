package modifier

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// CreateOptionGroup adds a group to a dish (at the end).
func (s *ModifierService) CreateOptionGroup(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.CreateOptionGroupRequest],
) (*connect.Response[inventoryifacev1.CreateOptionGroupResponse], error) {
	name, err := cleanName(req.Msg.Name, TokenGroupNameInvalid)
	if err != nil {
		return nil, err
	}
	if err := checkMax(req.Msg.MaxSelect); err != nil {
		return nil, err
	}
	var g model.MenuOptionGroup
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		p, err := loadDish(tx, req.Msg.ProductId)
		if err != nil {
			return err
		}
		taken, err := groupNameTaken(tx, p.ID, name, "")
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if taken {
			return common.TokenError(connect.CodeAlreadyExists, TokenGroupNameTaken)
		}
		next, err := nextSort(tx, &model.MenuOptionGroup{}, "product_id = ?", p.ID)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		g = model.MenuOptionGroup{ProductID: p.ID, Name: name, Required: req.Msg.Required, MaxSelect: req.Msg.MaxSelect, SortOrder: next}
		if err := tx.Create(&g).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		return nil
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	out, err := view(ctx, s.db, g.ProductID)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&inventoryifacev1.CreateOptionGroupResponse{Options: out, GroupId: g.ID}), nil
}
