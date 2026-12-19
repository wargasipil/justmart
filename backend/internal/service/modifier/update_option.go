package modifier

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// UpdateOption renames an option, changes its price and whether it is picked
// by default. A sale line already rung up keeps the price it was sold at.
func (s *ModifierService) UpdateOption(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.UpdateOptionRequest],
) (*connect.Response[inventoryifacev1.UpdateOptionResponse], error) {
	name, err := cleanName(req.Msg.Name, TokenOptionNameInvalid)
	if err != nil {
		return nil, err
	}
	if err := checkPrice(req.Msg.PriceDelta); err != nil {
		return nil, err
	}
	var productID string
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		o, g, err := loadOption(tx, req.Msg.Id)
		if err != nil {
			return err
		}
		productID = g.ProductID
		taken, err := optionNameTaken(tx, g.ID, name, o.ID)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if taken {
			return common.TokenError(connect.CodeAlreadyExists, TokenOptionNameTaken)
		}
		if err := tx.Model(o).Updates(map[string]any{"name": name, "price_delta": req.Msg.PriceDelta, "is_default": req.Msg.IsDefault}).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if req.Msg.IsDefault {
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
	return connect.NewResponse(&inventoryifacev1.UpdateOptionResponse{Options: out}), nil
}
