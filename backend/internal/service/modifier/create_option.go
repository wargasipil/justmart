package modifier

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// CreateOption adds an option to a group (at the end). A default in a
// pick-one group replaces the group's other default.
func (s *ModifierService) CreateOption(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.CreateOptionRequest],
) (*connect.Response[inventoryifacev1.CreateOptionResponse], error) {
	name, err := cleanName(req.Msg.Name, TokenOptionNameInvalid)
	if err != nil {
		return nil, err
	}
	if err := checkPrice(req.Msg.PriceDelta); err != nil {
		return nil, err
	}
	var productID string
	var o model.MenuOption
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		g, err := loadGroup(tx, req.Msg.GroupId)
		if err != nil {
			return err
		}
		productID = g.ProductID
		taken, err := optionNameTaken(tx, g.ID, name, "")
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if taken {
			return common.TokenError(connect.CodeAlreadyExists, TokenOptionNameTaken)
		}
		next, err := nextSort(tx, &model.MenuOption{}, "group_id = ?", g.ID)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		o = model.MenuOption{GroupID: g.ID, Name: name, PriceDelta: req.Msg.PriceDelta, IsDefault: req.Msg.IsDefault, SortOrder: next}
		if err := tx.Create(&o).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if o.IsDefault {
			return applyDefault(tx, g, o.ID)
		}
		return nil
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	out, err := view(ctx, s.db, productID)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&inventoryifacev1.CreateOptionResponse{Options: out, OptionId: o.ID}), nil
}
