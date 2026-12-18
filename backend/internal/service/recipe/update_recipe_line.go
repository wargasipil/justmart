package recipe

import (
	"context"
	"errors"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

func loadLine(db *gorm.DB, id string) (*model.ProductRecipeItem, error) {
	var l model.ProductRecipeItem
	if err := db.Where("id = ?", id).First(&l).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, common.TokenError(connect.CodeNotFound, TokenLineNotFound)
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &l, nil
}

// UpdateRecipeLine changes how much of its component a line takes.
func (s *RecipeService) UpdateRecipeLine(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.UpdateRecipeLineRequest],
) (*connect.Response[inventoryifacev1.UpdateRecipeLineResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	if req.Msg.QtyBase <= 0 || req.Msg.QtyBase > MaxQtyBase {
		return nil, common.TokenError(connect.CodeInvalidArgument, TokenQtyInvalid)
	}
	db := s.db.WithContext(ctx)
	l, err := loadLine(db, req.Msg.Id)
	if err != nil {
		return nil, err
	}
	if err := db.Model(l).Update("qty_base", req.Msg.QtyBase).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	p, err := loadProduct(db, l.ProductID)
	if err != nil {
		return nil, err
	}
	out, err := costing(ctx, s.db, caller, p)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&inventoryifacev1.UpdateRecipeLineResponse{Recipe: out}), nil
}
