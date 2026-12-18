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

// CopyRecipe copies every line of one item onto another item whose recipe is
// still empty (the menu page's Duplikat makes the copy, then this).
func (s *RecipeService) CopyRecipe(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.CopyRecipeRequest],
) (*connect.Response[inventoryifacev1.CopyRecipeResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	var to *model.Product
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		from, err := loadProduct(tx, req.Msg.FromProductId)
		if err != nil {
			return err
		}
		if to, err = loadItem(tx, req.Msg.ToProductId); err != nil {
			return err
		}
		if from.ID == to.ID {
			return common.TokenError(connect.CodeInvalidArgument, TokenSelf)
		}
		has, err := hasRecipe(tx, to.ID)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if has {
			return common.TokenError(connect.CodeFailedPrecondition, TokenTargetNotEmpty)
		}
		recipes, err := common.RecipesFor(tx, []string{from.ID})
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		lines := recipes[from.ID]
		if len(lines) == 0 {
			return common.TokenError(connect.CodeFailedPrecondition, TokenSourceEmpty)
		}
		for _, l := range lines {
			if _, err := checkComponent(tx, to.ID, l.ComponentProductID); err != nil {
				return err
			}
			cp := model.ProductRecipeItem{ProductID: to.ID, ComponentProductID: l.ComponentProductID, QtyBase: l.QtyBase, SortOrder: l.SortOrder}
			if err := tx.Create(&cp).Error; err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
		}
		return nil
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	out, err := costing(ctx, s.db, caller, to)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&inventoryifacev1.CopyRecipeResponse{Recipe: out}), nil
}
