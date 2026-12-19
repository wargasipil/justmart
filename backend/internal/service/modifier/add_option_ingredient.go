package modifier

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// AddOptionIngredient gives an option an ingredient ("Telur ceplok" takes 1
// butir of Telur ayam), per ONE base unit of the dish. Drawn at CompleteSale
// beside the dish's recipe.
func (s *ModifierService) AddOptionIngredient(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.AddOptionIngredientRequest],
) (*connect.Response[inventoryifacev1.AddOptionIngredientResponse], error) {
	if req.Msg.QtyBase <= 0 || req.Msg.QtyBase > MaxQtyBase {
		return nil, common.TokenError(connect.CodeInvalidArgument, TokenQtyInvalid)
	}
	var productID string
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		o, g, err := loadOption(tx, req.Msg.OptionId)
		if err != nil {
			return err
		}
		productID = g.ProductID
		c, err := checkComponent(tx, g.ProductID, req.Msg.ComponentId)
		if err != nil {
			return err
		}
		taken, err := common.ExistsBy(tx, &model.MenuOptionIngredient{}, "option_id = ? AND component_product_id = ?", o.ID, c.ID)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if taken {
			return common.TokenError(connect.CodeAlreadyExists, TokenComponentTaken)
		}
		next, err := nextSort(tx, &model.MenuOptionIngredient{}, "option_id = ?", o.ID)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		line := model.MenuOptionIngredient{OptionID: o.ID, ComponentProductID: c.ID, QtyBase: req.Msg.QtyBase, SortOrder: next}
		if err := tx.Create(&line).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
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
	return connect.NewResponse(&inventoryifacev1.AddOptionIngredientResponse{Options: out}), nil
}
