package recipe

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// AddRecipeLine adds a component to an item's recipe (at the end). One level
// deep: the component has no recipe of its own, and the item is no other
// recipe's component.
func (s *RecipeService) AddRecipeLine(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.AddRecipeLineRequest],
) (*connect.Response[inventoryifacev1.AddRecipeLineResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	if req.Msg.QtyBase <= 0 || req.Msg.QtyBase > MaxQtyBase {
		return nil, common.TokenError(connect.CodeInvalidArgument, TokenQtyInvalid)
	}
	var item *model.Product
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		p, err := loadItem(tx, req.Msg.ProductId)
		if err != nil {
			return err
		}
		item = p
		c, err := checkComponent(tx, p.ID, req.Msg.ComponentId)
		if err != nil {
			return err
		}
		taken, err := common.ExistsBy(tx, &model.ProductRecipeItem{}, "product_id = ? AND component_product_id = ?", p.ID, c.ID)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if taken {
			return common.TokenError(connect.CodeAlreadyExists, TokenComponentTaken)
		}
		var next int32
		if err := tx.Model(&model.ProductRecipeItem{}).Where("product_id = ?", p.ID).
			Select("COALESCE(MAX(sort_order), 0) + 1").Scan(&next).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		line := model.ProductRecipeItem{ProductID: p.ID, ComponentProductID: c.ID, QtyBase: req.Msg.QtyBase, SortOrder: next}
		if err := tx.Create(&line).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		return nil
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	out, err := costing(ctx, s.db, caller, item)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&inventoryifacev1.AddRecipeLineResponse{Recipe: out}), nil
}

// checkComponent: an active product, not the item, with no recipe of its own;
// and the item itself is no other recipe's component (one level deep).
func checkComponent(tx *gorm.DB, itemID, componentID string) (*model.Product, error) {
	c, err := loadProduct(tx, componentID)
	if err != nil {
		if connect.CodeOf(err) == connect.CodeNotFound {
			return nil, common.TokenError(connect.CodeNotFound, TokenComponentNotFound)
		}
		return nil, err
	}
	if c.ID == itemID {
		return nil, common.TokenError(connect.CodeInvalidArgument, TokenSelf)
	}
	if !c.Active {
		return nil, common.TokenError(connect.CodeFailedPrecondition, TokenComponentArchived)
	}
	has, err := hasRecipe(tx, c.ID)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if has {
		return nil, common.TokenError(connect.CodeFailedPrecondition, TokenComponentHasRecipe)
	}
	used, err := usedAsComponent(tx, itemID)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if used {
		return nil, common.TokenError(connect.CodeFailedPrecondition, TokenUsedAsComponent)
	}
	return c, nil
}
